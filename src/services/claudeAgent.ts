import * as vscode from 'vscode';
import { ClaudePromptContext, ReproducePlan, PlanGenerationResult, ClaudeApiConfig, PlanStep, Issue, TestRun, FixHintsGenerationResult, FixHint } from '../types';
import { buildGitContext, buildFileContext, validatePlanJson } from '../util';

export class ClaudeAgent {
    private config: ClaudeApiConfig;

    constructor() {
        const configuration = vscode.workspace.getConfiguration('debugHistory');
        this.config = {
            apiKey: configuration.get('claudeApiKey') || '',
            model: configuration.get('claudeModel') || 'claude-3-5-sonnet-20241022',
            maxTokens: configuration.get('claudeMaxTokens') || 4096,
            temperature: configuration.get('claudeTemperature') || 0.1
        };
    }

    public async generatePlan(issue: Issue, workspaceRoot: string, cancellationToken?: vscode.CancellationToken): Promise<PlanGenerationResult> {
        try {
            // Build context for Claude
            const gitContext = await buildGitContext(workspaceRoot, issue.filePath);
            const fileContext = await buildFileContext(issue.filePath, issue.lineNumber);
            
            const promptContext: ClaudePromptContext = {
                issue,
                gitContext: {
                    currentCommit: gitContext.commit,
                    currentBranch: gitContext.branch,
                    workspaceRoot,
                    relevantFiles: fileContext
                },
                workspaceContext: {
                    filePath: issue.filePath,
                    lineNumber: issue.lineNumber,
                    gitCommit: issue.gitCommit,
                    gitBranch: issue.gitBranch,
                    workspaceRoot: issue.workspaceRoot
                }
            };

            // Generate plan using Claude API
            const claudeResponse = await this.callClaudeApi(promptContext, cancellationToken);
            
            // Parse and validate the response
            const plan = this.parsePlanFromResponse(claudeResponse, issue);
            
            if (!plan) {
                return {
                    success: false,
                    error: 'Failed to parse plan from Claude response',
                    claudeResponse
                };
            }

            // Validate plan structure
            const validationResult = validatePlanJson(plan);
            if (!validationResult.valid) {
                return {
                    success: false,
                    error: `Invalid plan structure: ${validationResult.error}`,
                    claudeResponse
                };
            }

            return {
                success: true,
                plan,
                claudeResponse
            };

        } catch (error) {
            return {
                success: false,
                error: `Failed to generate plan: ${error instanceof Error ? error.message : String(error)}`
            };
        }
    }

    private async callClaudeApi(context: ClaudePromptContext, cancellationToken?: vscode.CancellationToken): Promise<string> {
        if (!this.config.apiKey) {
            throw new Error('Claude API key not configured. Please set debugHistory.claudeApiKey in VS Code settings.');
        }

        const systemPrompt = this.buildSystemPrompt();
        const userPrompt = this.buildUserPrompt(context);

        // Create AbortController for cancellation
        const abortController = new AbortController();
        
        // Wire cancellation token to abort controller
        if (cancellationToken) {
            cancellationToken.onCancellationRequested(() => {
                abortController.abort();
            });
        }

        const response = await fetch('https://api.anthropic.com/v1/messages', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-api-key': this.config.apiKey,
                'anthropic-version': '2023-06-01'
            },
            body: JSON.stringify({
                model: this.config.model,
                max_tokens: this.config.maxTokens,
                temperature: this.config.temperature,
                system: systemPrompt,
                messages: [
                    {
                        role: 'user',
                        content: userPrompt
                    }
                ]
            }),
            signal: abortController.signal
        });

        if (!response.ok) {
            const errorText = await response.text();
            throw new Error(`Claude API error: ${response.status} ${response.statusText} - ${errorText}`);
        }

        const result = await response.json();
        
        if (result.error) {
            throw new Error(`Claude API error: ${result.error.message || result.error}`);
        }

        // Harden response parsing - ensure content is array and extract text blocks
        if (!Array.isArray(result.content)) {
            throw new Error('Invalid Claude API response: content is not an array');
        }

        const textBlocks = result.content
            .filter(block => block && block.type === 'text')
            .map(block => block.text);

        if (textBlocks.length === 0) {
            throw new Error('No text content found in Claude API response');
        }

        return textBlocks.join('\n');
    }

    private buildSystemPrompt(): string {
        return `You are a Debug Orchestrator Agent inside a VS Code extension.
Goal: read a developer Issue, propose a deterministic Reproduce Plan,
then execute it via Playwright MCP, and log everything through MySQL MCP.

Constraints:
- Plans must be idempotent and headless by default.
- Always capture artifacts: trace, screenshots on failure.
- Always write TestRun + Artifacts + Events into MySQL with tight schema.

Tools:
- playwright-mcp: { run(plan), trace(start|stop), screenshot(selector?) ... }
- mysql-mcp: { execute(sql, params?), insert(table, row), query(sql, params?) }

Return format:
{ "plan": {...}, "execution": {"command": "...", "result":"passed|failed|error", "duration_ms":1234},
  "artifacts":[{"kind":"trace","path":"..."}], "hints":[ "...", "..."] }

For this phase, return only the plan JSON under key "plan" without executing.`;
    }

    private buildUserPrompt(context: ClaudePromptContext): string {
        const { issue, gitContext, workspaceContext } = context;

        const prompt = `Issue Context:
- id: ${issue.id.toString()}
- title: ${issue.title}
- description: ${issue.description}
- file: ${issue.filePath || 'unknown'}${issue.lineNumber ? ':' + issue.lineNumber : ''}
- repo: ${issue.repo || 'unknown'} @ ${issue.branch || gitContext.currentBranch || 'unknown'}
- tags: ${issue.tags || '[]'}
- last commit: ${gitContext.currentCommit || 'unknown'}
- env: BASE_URL=http://localhost:3000, HEADLESS=true

Task:
1) Propose Reproduce Plan (JSON) with precise steps using Playwright semantics.
2) Execute the plan via playwright-mcp.
3) On finish, write MySQL rows: test_runs, artifacts, debug_events (run_started, run_finished, hint_generated).
4) If failed, generate 2–3 actionable fix hints.`;

        return prompt;
    }

    private parsePlanFromResponse(response: string, issue: Issue): ReproducePlan | null {
        try {
            // Try to extract JSON from the response
            const jsonMatch = response.match(/\{[\s\S]*\}/);
            if (!jsonMatch) {
                return null;
            }

            const responseData = JSON.parse(jsonMatch[0]);
            
            // Handle the spec's format where plan is under "plan" key
            const planData = responseData.plan || responseData;
            
            // Convert roadmap spec format to internal ReproducePlan format
            const convertedSteps = (planData.steps || []).map((step: any) => ({
                type: this.mapActionToType(step.action),
                selector: step.selector,
                value: step.value || step.url,
                timeout: step.timeout || 5000,
                description: step.description || `${step.action} ${step.selector || step.url || ''}`,
                expected: step.expected
            }));

            // Extract base URL from env
            const baseUrl = planData.env?.BASE_URL || 'http://localhost:3000';
            const headless = planData.env?.HEADLESS ?? true;
            
            // Ensure required fields and add metadata
            const plan: ReproducePlan = {
                id: planData.id || `plan-${Date.now()}`,
                title: planData.title || `Reproduction plan for ${issue.title}`,
                description: planData.description || `Automated reproduction of issue: ${issue.description}`,
                environment: {
                    baseUrl,
                    viewport: planData.viewport || { width: 1280, height: 720 },
                    browser: planData.browser || 'chromium',
                    headless,
                    slowMo: planData.slowMo || 100
                },
                steps: convertedSteps,
                expectedOutcome: planData.expectedOutcome || 'Issue should be reproduced',
                metadata: {
                    generatedAt: new Date(),
                    issueId: issue.id.toString(),
                    gitContext: issue.gitCommit ? {
                        commit: issue.gitCommit,
                        branch: issue.gitBranch || 'unknown',
                        files: issue.filePath ? [issue.filePath] : []
                    } : undefined
                }
            };

            return plan;
        } catch (error) {
            console.error('Failed to parse Claude response as JSON:', error);
            return null;
        }
    }

    private mapActionToType(action: string): string {
        const actionMap: { [key: string]: string } = {
            'goto': 'navigate',
            'fill': 'type',
            'click': 'click',
            'assert': 'assertion',
            'wait': 'wait'
        };
        
        return actionMap[action] || 'custom';
    }

    public updateConfig(newConfig: Partial<ClaudeApiConfig>): void {
        this.config = { ...this.config, ...newConfig };
    }

    public getConfig(): ClaudeApiConfig {
        return { ...this.config };
    }

    public async generateFixHints(testRun: TestRun, issue: Issue, cancellationToken?: vscode.CancellationToken): Promise<FixHintsGenerationResult> {
        try {
            if (!this.config.apiKey) {
                throw new Error('Claude API key not configured. Please set debugHistory.claudeApiKey in VS Code settings.');
            }

            // Analyze the test failure to generate fix hints
            const analysisPrompt = this.buildFixHintsPrompt(testRun, issue);
            const claudeResponse = await this.callClaudeForFixHints(analysisPrompt, cancellationToken);
            
            // Parse the response to extract fix hints
            const hints = this.parseFixHintsFromResponse(claudeResponse, testRun);
            
            return {
                success: true,
                hints,
                analysisDetails: {
                    errorType: this.identifyErrorType(testRun),
                    rootCause: testRun.errorMessage || 'Unknown error',
                    context: `Test run ${testRun.id} for issue "${issue.title}"`
                }
            };

        } catch (error) {
            return {
                success: false,
                hints: [],
                error: `Failed to generate fix hints: ${error instanceof Error ? error.message : String(error)}`
            };
        }
    }

    private buildFixHintsPrompt(testRun: TestRun, issue: Issue): string {
        const errorAnalysis = `
Test Execution Failure Analysis:
- Test Run ID: ${testRun.id}
- Issue: ${issue.title}
- Description: ${issue.description}
- Status: ${testRun.status}
- Error Message: ${testRun.errorMessage || 'N/A'}
- Duration: ${testRun.duration_ms || 0}ms
- STDOUT: ${testRun.stdout || 'N/A'}
- STDERR: ${testRun.stderr || 'N/A'}
- Command: ${testRun.command || 'N/A'}
- Runner: ${testRun.runner || 'N/A'}

Context:
- File Path: ${issue.filePath || 'unknown'}
- Line Number: ${issue.lineNumber || 'unknown'}
- Severity: ${issue.severity || 'medium'}
- Tags: ${issue.tags || '[]'}

Task: Analyze this test failure and generate 2-3 actionable fix hints that help developers resolve the issue.
Focus on the most likely root causes and provide specific, actionable recommendations.

Return format:
{
  "hints": [
    {
      "id": "hint-1",
      "title": "Short descriptive title",
      "description": "Detailed description of the issue",
      "actionText": "Specific action to take",
      "priority": "high|medium|low",
      "category": "assertion|timeout|element|network|code|environment",
      "confidence": 0.85,
      "recommendation": "Detailed recommendation with code examples if applicable"
    }
  ]
}`;

        return errorAnalysis;
    }

    private async callClaudeForFixHints(prompt: string, cancellationToken?: vscode.CancellationToken): Promise<string> {
        const systemPrompt = `You are an expert debugging assistant that analyzes test failures and generates actionable fix hints.

Your goal is to:
1. Analyze the test failure details (error messages, stdout, stderr)
2. Identify the root cause of the failure
3. Generate 2-3 specific, actionable fix hints
4. Prioritize hints based on likelihood of success
5. Provide clear recommendations with code examples when applicable

Focus on common failure patterns:
- Assertion failures: Check expected vs actual values
- Timeout errors: Review wait conditions and selectors
- Element not found: Verify selectors and DOM state
- Network errors: Check endpoints and timing
- Code errors: Examine syntax and logic
- Environment issues: Review configuration and dependencies

Return valid JSON with the hints array as specified in the prompt.`;

        // Create AbortController for cancellation
        const abortController = new AbortController();
        
        // Wire cancellation token to abort controller
        if (cancellationToken) {
            cancellationToken.onCancellationRequested(() => {
                abortController.abort();
            });
        }

        const response = await fetch('https://api.anthropic.com/v1/messages', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-api-key': this.config.apiKey,
                'anthropic-version': '2023-06-01'
            },
            body: JSON.stringify({
                model: this.config.model,
                max_tokens: 2048,
                temperature: 0.3,
                system: systemPrompt,
                messages: [
                    {
                        role: 'user',
                        content: prompt
                    }
                ]
            }),
            signal: abortController.signal
        });

        if (!response.ok) {
            const errorText = await response.text();
            throw new Error(`Claude API error: ${response.status} ${response.statusText} - ${errorText}`);
        }

        const result = await response.json();
        
        if (result.error) {
            throw new Error(`Claude API error: ${result.error.message || result.error}`);
        }

        // Extract text content from response
        if (!Array.isArray(result.content)) {
            throw new Error('Invalid Claude API response: content is not an array');
        }

        const textBlocks = result.content
            .filter(block => block && block.type === 'text')
            .map(block => block.text);

        if (textBlocks.length === 0) {
            throw new Error('No text content found in Claude API response');
        }

        return textBlocks.join('\n');
    }

    private parseFixHintsFromResponse(response: string, testRun: TestRun): FixHint[] {
        try {
            // Try to extract JSON from the response
            const jsonMatch = response.match(/\{[\s\S]*\}/);
            if (!jsonMatch) {
                return this.generateFallbackHints(testRun);
            }

            const responseData = JSON.parse(jsonMatch[0]);
            
            if (!responseData.hints || !Array.isArray(responseData.hints)) {
                return this.generateFallbackHints(testRun);
            }

            // Validate and convert hints
            const hints: FixHint[] = responseData.hints.map((hint: any, index: number) => ({
                id: hint.id || `hint-${Date.now()}-${index}`,
                title: hint.title || 'Fix Suggestion',
                description: hint.description || 'No description provided',
                actionText: hint.actionText || 'No action specified',
                priority: this.validatePriority(hint.priority),
                category: this.validateCategory(hint.category),
                confidence: typeof hint.confidence === 'number' ? Math.max(0, Math.min(1, hint.confidence)) : 0.5,
                recommendation: hint.recommendation || hint.description || 'No recommendation provided'
            }));

            return hints.slice(0, 3); // Limit to 3 hints as per specification

        } catch (error) {
            console.error('Failed to parse fix hints from Claude response:', error);
            return this.generateFallbackHints(testRun);
        }
    }

    private generateFallbackHints(testRun: TestRun): FixHint[] {
        const errorType = this.identifyErrorType(testRun);
        const hints: FixHint[] = [];

        // Generate basic hints based on error type and available information
        if (errorType.includes('timeout')) {
            hints.push({
                id: `fallback-timeout-${Date.now()}`,
                title: 'Increase Timeout Duration',
                description: 'The test may be timing out due to slow response or loading times.',
                actionText: 'Increase timeout values in test configuration',
                priority: 'high',
                category: 'timeout',
                confidence: 0.7,
                recommendation: 'Consider increasing timeout values or adding explicit wait conditions for elements to load.'
            });
        }

        if (errorType.includes('assertion') || testRun.errorMessage?.includes('expected')) {
            hints.push({
                id: `fallback-assertion-${Date.now()}`,
                title: 'Review Assertion Logic',
                description: 'The test assertion is failing, indicating unexpected behavior.',
                actionText: 'Check expected vs actual values',
                priority: 'high',
                category: 'assertion',
                confidence: 0.8,
                recommendation: 'Review the assertion logic and verify that expected values match the actual application behavior.'
            });
        }

        if (errorType.includes('element') || testRun.errorMessage?.includes('selector')) {
            hints.push({
                id: `fallback-element-${Date.now()}`,
                title: 'Verify Element Selectors',
                description: 'The test cannot find the expected DOM elements.',
                actionText: 'Update or verify CSS selectors',
                priority: 'medium',
                category: 'element',
                confidence: 0.6,
                recommendation: 'Check that the CSS selectors are correct and that the elements exist in the DOM when the test runs.'
            });
        }

        return hints.length > 0 ? hints : [{
            id: `fallback-generic-${Date.now()}`,
            title: 'Review Test Implementation',
            description: 'The test is failing and requires manual investigation.',
            actionText: 'Manually review test code and application behavior',
            priority: 'medium',
            category: 'code',
            confidence: 0.4,
            recommendation: 'Manually review the test implementation and compare with the actual application behavior to identify the issue.'
        }];
    }

    private identifyErrorType(testRun: TestRun): string {
        const errorMessage = (testRun.errorMessage || '').toLowerCase();
        const stderr = (testRun.stderr || '').toLowerCase();
        const stdout = (testRun.stdout || '').toLowerCase();
        
        const allOutput = `${errorMessage} ${stderr} ${stdout}`;

        if (allOutput.includes('timeout')) return 'timeout';
        if (allOutput.includes('assertion') || allOutput.includes('expected')) return 'assertion';
        if (allOutput.includes('selector') || allOutput.includes('element')) return 'element';
        if (allOutput.includes('network') || allOutput.includes('fetch') || allOutput.includes('http')) return 'network';
        if (allOutput.includes('syntax') || allOutput.includes('reference')) return 'code';
        if (allOutput.includes('environment') || allOutput.includes('config')) return 'environment';
        
        return 'unknown';
    }

    private validatePriority(priority: any): 'high' | 'medium' | 'low' {
        if (typeof priority === 'string' && ['high', 'medium', 'low'].includes(priority)) {
            return priority as 'high' | 'medium' | 'low';
        }
        return 'medium';
    }

    private validateCategory(category: any): 'assertion' | 'timeout' | 'element' | 'network' | 'code' | 'environment' {
        if (typeof category === 'string' && ['assertion', 'timeout', 'element', 'network', 'code', 'environment'].includes(category)) {
            return category as 'assertion' | 'timeout' | 'element' | 'network' | 'code' | 'environment';
        }
        return 'code';
    }
}