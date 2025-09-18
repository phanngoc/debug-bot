import { MCPConfig, MCPEndpoint, Issue, TestRun, Artifact, MCPToolCall, MCPResponse, ReproducePlan, PlaywrightExecutionResult, ArtifactCollectionResult, TestExecutionProgress, RetryPolicy, TimeoutConfig } from '../types';
import { getMCPConfig, showErrorMessage, validateMCPEndpoint } from '../util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { RetryService } from './retryService';
import { SecretMaskingService } from './secretMaskingService';
import { TelemetryService } from './telemetryService';
import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';

export class MCPClient {
    private config: MCPConfig;
    private isConnected: boolean = false;
    private mysqlClient: Client | null = null;
    private playwrightClient: Client | null = null;
    private retryService: RetryService;
    private secretMaskingService: SecretMaskingService;
    private telemetryService: TelemetryService | null = null;

    constructor(
        retryService: RetryService,
        secretMaskingService: SecretMaskingService,
        telemetryService?: TelemetryService
    ) {
        this.config = getMCPConfig();
        this.retryService = retryService;
        this.secretMaskingService = secretMaskingService;
        this.telemetryService = telemetryService || null;
    }

    async connect(): Promise<boolean> {
        const startTime = Date.now();
        
        try {
            return await this.retryService.executeWithRetry(
                async () => {
                    const maskedConfig = this.secretMaskingService.maskSecretsInObject(this.config.endpoints);
                    console.log('Connecting to MCP servers...', maskedConfig);
                    
                    if (!validateMCPEndpoint(this.config.endpoints.mysql)) {
                        throw new Error('Invalid MySQL MCP endpoint URL');
                    }
                    
                    if (!validateMCPEndpoint(this.config.endpoints.playwright)) {
                        throw new Error('Invalid Playwright MCP endpoint URL');
                    }
                    
                    // TODO: Implement actual MCP connection with @modelcontextprotocol/sdk
                    // For now, simulate connection
                    await new Promise(resolve => setTimeout(resolve, 1000));
                    
                    this.isConnected = true;
                    
                    this.telemetryService?.trackUsage('mcp_client', 'connect', {
                        duration: Date.now() - startTime,
                        success: true
                    });
                    
                    return true;
                },
                'mcp_connect',
                { endpoints: Object.keys(this.config.endpoints) }
            );
        } catch (error) {
            this.telemetryService?.trackError(error as Error, {
                operation: 'mcp_connect',
                duration: Date.now() - startTime
            });
            
            const maskedError = this.secretMaskingService.maskSecrets(
                error instanceof Error ? error.message : String(error)
            );
            await showErrorMessage(`Failed to connect to MCP servers: ${maskedError}`);
            return false;
        }
    }

    async disconnect(): Promise<void> {
        try {
            console.log('Disconnecting from MCP servers...');
            
            if (this.mysqlClient) {
                await this.mysqlClient.close();
                this.mysqlClient = null;
            }
            
            if (this.playwrightClient) {
                await this.playwrightClient.close();
                this.playwrightClient = null;
            }
            
            this.isConnected = false;
        } catch (error) {
            console.error('Error disconnecting from MCP servers:', error);
        }
    }

    async executeSQL(query: string, params?: any[]): Promise<MCPResponse> {
        try {
            if (!this.isConnected) {
                await this.connect();
            }

            // TODO: Implement MySQL MCP SQL execution for Claude investigation
            console.log('Executing SQL query for Claude investigation:', query, params);
            
            // Simulate SQL execution
            await new Promise(resolve => setTimeout(resolve, 500));
            
            return {
                result: {
                    rows: [],
                    affectedRows: 0
                }
            };
        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : 'Unknown error';
            return {
                error: `Failed to execute SQL query: ${errorMessage}`
            };
        }
    }

    async runPlaywrightTest(issue: Issue): Promise<TestRun | null> {
        try {
            if (!this.isConnected) {
                await this.connect();
            }

            // TODO: Implement Playwright MCP call to run test for Claude investigation
            console.log('Running Playwright test for issue:', issue.id);
            
            // Simulate test execution
            await new Promise(resolve => setTimeout(resolve, 3000));
            
            // Return mock test run for now
            const testRun: TestRun = {
                id: BigInt(Date.now()),
                issueId: issue.id,
                status: 'success',
                startedAt: new Date(),
                completedAt: new Date(),
                claudeSessionId: `claude_${Date.now()}`,
                playwrightTrace: `/traces/trace_${Date.now()}.zip`,
                output: 'Mock Playwright test execution completed successfully.',
                runner: 'playwright',
                plan: 'automated test execution',
                command: 'npx playwright test',
                result: 'passed',
                duration_ms: 3000,
                stdout: 'Test executed successfully',
                stderr: ''
            };
            
            return testRun;
        } catch (error) {
            await showErrorMessage(`Failed to run Playwright test: ${error}`);
            return null;
        }
    }

    async invokeClaudeAnalysis(issue: Issue): Promise<string> {
        try {
            console.log('Invoking Claude analysis for issue:', issue.id);
            
            // TODO: Phase 2 - Use Claude API to analyze issue with MCP server access
            // Claude will use this.executeSQL() to investigate the application database
            // and this.runPlaywrightTest() to reproduce issues
            
            // Simulate Claude analysis
            await new Promise(resolve => setTimeout(resolve, 2000));
            
            return `Mock Claude analysis for "${issue.title}": This appears to be a ${issue.status} issue that requires further investigation using application database queries and automated testing.`;
        } catch (error) {
            await showErrorMessage(`Failed to invoke Claude analysis: ${error}`);
            return 'Analysis failed';
        }
    }

    async executePlaywrightPlan(plan: ReproducePlan, progressCallback?: (progress: TestExecutionProgress) => void): Promise<PlaywrightExecutionResult> {
        const startTime = Date.now();
        
        try {
            return await this.retryService.executeWithRetry(
                async () => {
                    if (!this.isConnected) {
                        await this.connect();
                    }

                    const maskedPlanId = this.secretMaskingService.maskSecrets(plan.id);
                    console.log('Executing Playwright plan:', maskedPlanId);
            
                    progressCallback?.({
                        status: 'initializing',
                        message: 'Initializing Playwright execution...'
                    });

                    const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
                    if (!workspaceRoot) {
                        throw new Error('No workspace folder found');
                    }

                    const artifactsDir = path.join(workspaceRoot, '.debug-bot', 'artifacts', plan.id);
                    await fs.promises.mkdir(artifactsDir, { recursive: true });

                    progressCallback?.({
                        status: 'executing',
                        currentStep: 0,
                        totalSteps: plan.steps.length,
                        message: 'Executing Playwright steps...'
                    });

                    const stepResults = [];
                    const screenshots = [];
                    const logs = [];
                    let tracePath: string | undefined;
                    let videoPath: string | undefined;
                    
                    // Execute each step via Playwright MCP
                    for (let i = 0; i < plan.steps.length; i++) {
                        const step = plan.steps[i];
                        
                        progressCallback?.({
                            status: 'executing',
                            currentStep: i + 1,
                            totalSteps: plan.steps.length,
                            message: `Executing step: ${step.description}`
                        });

                        const stepStart = Date.now();
                        
                        try {
                            // Call Playwright MCP tool based on step type with retry logic
                            const mcpResult = await this.retryService.executeWithRetry(
                                () => this.executePlaywrightStep(step),
                                `playwright_step_${i}`,
                                { stepType: step.type, stepDescription: step.description }
                            );
                            
                            const stepDuration = Date.now() - stepStart;
                            const screenshotPath = await this.captureStepScreenshot(artifactsDir, i);
                            
                            if (screenshotPath) {
                                screenshots.push(screenshotPath);
                            }
                            
                            stepResults.push({
                                step,
                                result: mcpResult.success ? 'success' : 'failure',
                                duration: stepDuration,
                                error: mcpResult.error ? this.secretMaskingService.maskSecrets(mcpResult.error) : undefined,
                                screenshot: screenshotPath
                            });
                            
                            if (!mcpResult.success && step.type === 'assertion') {
                                break; // Stop on failed assertion
                            }
                            
                        } catch (error) {
                            const stepDuration = Date.now() - stepStart;
                            const maskedError = this.secretMaskingService.maskSecrets(
                                error instanceof Error ? error.message : 'Unknown error'
                            );
                            
                            stepResults.push({
                                step,
                                result: 'failure',
                                duration: stepDuration,
                                error: maskedError
                            });
                            
                            // Check if this is a flaky test pattern
                            if (this.retryService.isFlakyTest(`playwright_step_${i}`)) {
                                this.telemetryService?.trackUsage('playwright', 'flaky_test_detected', {
                                    stepIndex: i,
                                    stepType: step.type
                                });
                            }
                            
                            break;
                        }
                    }

                    progressCallback?.({
                        status: 'collecting_artifacts',
                        message: 'Collecting test artifacts...'
                    });

                    // Collect trace and video if available
                    tracePath = await this.collectTrace(artifactsDir);
                    videoPath = await this.collectVideo(artifactsDir);
                    
                    // Collect logs with secret masking
                    const logsPath = path.join(artifactsDir, 'execution.log');
                    await this.collectLogs(logsPath, stepResults);
                    logs.push(logsPath);

                    const totalDuration = stepResults.reduce((sum, result) => sum + result.duration, 0);
                    const success = stepResults.every(result => result.result === 'success');

                    progressCallback?.({
                        status: 'completed',
                        message: success ? 'Test execution completed successfully' : 'Test execution completed with errors'
                    });

                    // Track telemetry for the entire test execution
                    this.telemetryService?.trackTestExecution({
                        planId: plan.id,
                        duration: totalDuration,
                        success,
                        stepCount: plan.steps.length,
                        retryCount: 0, // This will be updated by retry service
                        hasArtifacts: !!(tracePath || videoPath || screenshots.length > 0)
                    });

                    const result = {
                        success,
                        duration: totalDuration,
                        error: success ? undefined : 'One or more steps failed',
                        steps: stepResults,
                        artifacts: {
                            trace: tracePath,
                            video: videoPath,
                            screenshots,
                            logs
                        },
                        testOutput: {
                            stdout: this.secretMaskingService.maskSecrets(
                                stepResults.map(r => r.step.description).join('\n')
                            ),
                            stderr: this.secretMaskingService.maskSecrets(
                                stepResults.filter(r => r.error).map(r => r.error).join('\n')
                            )
                        }
                    };

                    return result;
                },
                'playwright_plan_execution',
                { planId: plan.id, stepCount: plan.steps.length }
            );

        } catch (error) {
            const maskedError = this.secretMaskingService.maskSecrets(
                error instanceof Error ? error.message : 'Unknown error'
            );
            
            this.telemetryService?.trackError(error as Error, {
                operation: 'playwright_plan_execution',
                planId: plan.id,
                duration: Date.now() - startTime
            });

            progressCallback?.({
                status: 'failed',
                message: `Execution failed: ${maskedError}`
            });

            return {
                success: false,
                duration: Date.now() - startTime,
                error: maskedError,
                steps: [],
                artifacts: {
                    screenshots: [],
                    logs: []
                },
                testOutput: {
                    stdout: '',
                    stderr: maskedError
                }
            };
        }
    }

    private async executePlaywrightStep(step: any): Promise<{ success: boolean; error?: string }> {
        try {
            if (!this.playwrightClient) {
                // Initialize Playwright MCP client if needed
                const transport = new StdioClientTransport({
                    command: 'npx',
                    args: ['@modelcontextprotocol/server-playwright']
                });
                
                this.playwrightClient = new Client({
                    name: 'debug-bot-client',
                    version: '1.0.0'
                }, {
                    capabilities: {}
                });
                
                await this.playwrightClient.connect(transport);
            }

            // Execute step based on type using MCP tools
            switch (step.type) {
                case 'navigate':
                    await this.playwrightClient.request({
                        method: 'tools/call',
                        params: {
                            name: 'mcp__playwright__browser_navigate',
                            arguments: {
                                url: step.value
                            }
                        }
                    });
                    break;
                    
                case 'click':
                    await this.playwrightClient.request({
                        method: 'tools/call',
                        params: {
                            name: 'mcp__playwright__browser_click',
                            arguments: {
                                element: step.description,
                                ref: step.selector
                            }
                        }
                    });
                    break;
                    
                case 'type':
                    await this.playwrightClient.request({
                        method: 'tools/call',
                        params: {
                            name: 'mcp__playwright__browser_type',
                            arguments: {
                                element: step.description,
                                ref: step.selector,
                                text: step.value
                            }
                        }
                    });
                    break;
                    
                case 'wait':
                    await this.playwrightClient.request({
                        method: 'tools/call',
                        params: {
                            name: 'mcp__playwright__browser_wait_for',
                            arguments: {
                                time: step.timeout ? step.timeout / 1000 : 1
                            }
                        }
                    });
                    break;
                    
                case 'assertion':
                    // Take snapshot and verify expected content
                    const snapshot = await this.playwrightClient.request({
                        method: 'tools/call',
                        params: {
                            name: 'mcp__playwright__browser_snapshot',
                            arguments: {}
                        }
                    });
                    
                    // Simple text-based assertion
                    if (step.expected && snapshot.result && !snapshot.result.toString().includes(step.expected)) {
                        return { success: false, error: `Expected content not found: ${step.expected}` };
                    }
                    break;
                    
                default:
                    console.warn(`Unknown step type: ${step.type}`);
            }
            
            return { success: true };
        } catch (error) {
            return {
                success: false,
                error: error instanceof Error ? error.message : 'Unknown error'
            };
        }
    }

    private async captureStepScreenshot(artifactsDir: string, stepIndex: number): Promise<string | undefined> {
        try {
            if (!this.playwrightClient) {
                return undefined;
            }
            
            const screenshotPath = path.join(artifactsDir, `step-${stepIndex}.png`);
            
            await this.playwrightClient.request({
                method: 'tools/call',
                params: {
                    name: 'mcp__playwright__browser_take_screenshot',
                    arguments: {
                        filename: screenshotPath,
                        type: 'png'
                    }
                }
            });
            
            return screenshotPath;
        } catch (error) {
            console.error('Failed to capture screenshot:', error);
            return undefined;
        }
    }

    private async collectTrace(artifactsDir: string): Promise<string | undefined> {
        try {
            const tracePath = path.join(artifactsDir, 'trace.zip');
            // Trace collection would be handled by Playwright MCP automatically
            // Check if trace file exists and return path
            if (await fs.promises.access(tracePath).then(() => true).catch(() => false)) {
                return tracePath;
            }
            return undefined;
        } catch (error) {
            console.error('Failed to collect trace:', error);
            return undefined;
        }
    }

    private async collectVideo(artifactsDir: string): Promise<string | undefined> {
        try {
            const videoPath = path.join(artifactsDir, 'test-video.webm');
            // Video collection would be handled by Playwright MCP automatically
            // Check if video file exists and return path
            if (await fs.promises.access(videoPath).then(() => true).catch(() => false)) {
                return videoPath;
            }
            return undefined;
        } catch (error) {
            console.error('Failed to collect video:', error);
            return undefined;
        }
    }

    private async collectLogs(logsPath: string, stepResults: any[]): Promise<void> {
        try {
            const logContent = stepResults.map((result, index) => {
                const maskedDescription = this.secretMaskingService.maskSecrets(result.step.description);
                const maskedError = result.error ? this.secretMaskingService.maskSecrets(result.error) : '';
                
                return `Step ${index + 1}: ${maskedDescription}\n` +
                       `Result: ${result.result}\n` +
                       `Duration: ${result.duration}ms\n` +
                       (maskedError ? `Error: ${maskedError}\n` : '') +
                       '---\n';
            }).join('\n');
            
            const maskedLogContent = this.secretMaskingService.maskSecrets(logContent);
            await fs.promises.writeFile(logsPath, maskedLogContent, 'utf8');
        } catch (error) {
            console.error('Failed to collect logs:', error);
        }
    }

    async collectArtifacts(testRunId: bigint, artifactsDir: string): Promise<ArtifactCollectionResult> {
        try {
            const artifacts = [];
            const errors = [];
            
            // Collect all files from artifacts directory
            const files = await fs.promises.readdir(artifactsDir, { withFileTypes: true });
            
            for (const file of files) {
                if (file.isFile()) {
                    const filePath = path.join(artifactsDir, file.name);
                    const stats = await fs.promises.stat(filePath);
                    
                    let type: Artifact['type'] = 'log';
                    if (file.name.endsWith('.png') || file.name.endsWith('.jpg')) {
                        type = 'screenshot';
                    } else if (file.name.endsWith('.webm') || file.name.endsWith('.mp4')) {
                        type = 'video';
                    } else if (file.name.endsWith('.zip') && file.name.includes('trace')) {
                        type = 'trace';
                    }
                    
                    artifacts.push({
                        type,
                        filePath,
                        size: stats.size,
                        description: `${type} artifact for test run ${testRunId}`
                    });
                }
            }
            
            return {
                success: true,
                artifacts,
                errors
            };
        } catch (error) {
            return {
                success: false,
                artifacts: [],
                errors: [error instanceof Error ? error.message : 'Unknown error']
            };
        }
    }

    async getTestResults(testRunId: bigint): Promise<PlaywrightExecutionResult | null> {
        try {
            // This would typically load results from database or artifacts
            // For now, return null as results are passed directly from executePlaywrightPlan
            return null;
        } catch (error) {
            console.error('Failed to get test results:', error);
            return null;
        }
    }

    async invokeMCPTool(toolCall: MCPToolCall): Promise<MCPResponse> {
        try {
            if (!this.isConnected) {
                await this.connect();
            }

            console.log('Invoking MCP tool for Claude:', toolCall);
            
            // TODO: Implement actual MCP tool invocation
            // This will be used by Claude to execute tools on MySQL and Playwright servers
            
            return {
                result: 'Mock MCP tool response'
            };
        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : 'Unknown error';
            return {
                error: `Failed to invoke MCP tool: ${errorMessage}`
            };
        }
    }

    isConnectionActive(): boolean {
        return this.isConnected;
    }

    updateConfig(newConfig: MCPConfig): void {
        this.config = newConfig;
        // Force reconnection with new config
        this.isConnected = false;
    }
}