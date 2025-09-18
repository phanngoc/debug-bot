import * as vscode from 'vscode';
import { Database } from '../services/db';
import { MCPClient } from '../services/mcpClient';
import { ReproducePlan, TestExecutionProgress, PlaywrightExecutionResult, Issue } from '../types';
import { showErrorMessage, showInfoMessage } from '../util';
import * as path from 'path';

export async function executePlan(planId: string, issueId: bigint): Promise<void> {
    try {
        const db = Database.getInstance();
        const mcpClient = new MCPClient();

        // Load the approved plan
        const issue = await db.getIssueById(issueId);
        if (!issue) {
            await showErrorMessage('Issue not found');
            return;
        }

        // Load the plan from debug events or issue metadata
        const debugEvents = await db.getDebugEvents(issueId);
        const planGeneratedEvent = debugEvents.find(event => 
            event.eventType === 'plan_generated' && event.payload
        );

        if (!planGeneratedEvent || !planGeneratedEvent.payload) {
            await showErrorMessage('No approved plan found for this issue');
            return;
        }

        const plan: ReproducePlan = JSON.parse(planGeneratedEvent.payload);

        // Record test run started
        await db.insertDebugEventForIssue(
            issueId,
            'run_started',
            `Starting execution of plan: ${plan.title}`,
            JSON.stringify({ planId: plan.id })
        );

        // Create test run record
        const testRunId = await db.insertTestRun({
            issueId,
            status: 'running',
            startedAt: new Date(),
            claudeSessionId: `plan_${planId}_${Date.now()}`,
            plan: JSON.stringify(plan),
            runner: 'playwright-mcp'
        });

        // Show progress to user
        await vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification,
            title: 'Executing Test Plan',
            cancellable: false
        }, async (progress) => {
            
            progress.report({ increment: 0, message: 'Initializing Playwright execution...' });

            // Execute the plan via Playwright MCP
            const executionResult = await mcpClient.executePlaywrightPlan(plan, (progressUpdate: TestExecutionProgress) => {
                const increment = progressUpdate.currentStep && progressUpdate.totalSteps ? 
                    (progressUpdate.currentStep / progressUpdate.totalSteps) * 100 : 0;
                
                progress.report({ 
                    increment: increment - (progress as any).lastIncrement || 0,
                    message: progressUpdate.message 
                });
                (progress as any).lastIncrement = increment;
            });

            progress.report({ increment: 90, message: 'Collecting artifacts and updating database...' });

            // Update test run with results
            const completedAt = new Date();
            const status = executionResult.success ? 'success' : 'failure';
            const errorMessage = executionResult.error;

            await db.updateTestRun(testRunId, {
                status,
                completedAt,
                errorMessage,
                output: JSON.stringify(executionResult),
                result: status,
                duration_ms: executionResult.duration,
                stdout: executionResult.testOutput.stdout,
                stderr: executionResult.testOutput.stderr
            });

            // Collect and store artifacts
            const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
            if (workspaceRoot) {
                const artifactsDir = path.join(workspaceRoot, '.debug-bot', 'artifacts', plan.id);
                const artifactCollection = await mcpClient.collectArtifacts(testRunId, artifactsDir);

                // Store artifact records in database
                for (const artifact of artifactCollection.artifacts) {
                    await db.insertArtifact({
                        testRunId,
                        type: artifact.type,
                        filePath: artifact.filePath,
                        description: artifact.description,
                        createdAt: new Date(),
                        size_bytes: artifact.size,
                        path: artifact.filePath
                    });
                }

                // Store trace path for easy access
                if (executionResult.artifacts.trace) {
                    await db.updateTestRun(testRunId, {
                        playwrightTrace: executionResult.artifacts.trace
                    });
                }
            }

            progress.report({ increment: 100, message: 'Test execution completed' });
        });

        // Record test run finished
        await db.insertDebugEventForIssue(
            issueId,
            'run_finished',
            `Plan execution completed with status: ${executionResult.success ? 'success' : 'failure'}`,
            JSON.stringify({
                testRunId: testRunId.toString(),
                success: executionResult.success,
                duration: executionResult.duration,
                artifactsCount: executionResult.artifacts.screenshots.length + 
                              (executionResult.artifacts.trace ? 1 : 0) +
                              (executionResult.artifacts.video ? 1 : 0) +
                              executionResult.artifacts.logs.length
            })
        );

        // Notify user of completion
        const message = executionResult.success 
            ? `Test plan executed successfully in ${executionResult.duration}ms`
            : `Test plan failed: ${executionResult.error}`;

        if (executionResult.success) {
            await showInfoMessage(message);
        } else {
            await showErrorMessage(message);
        }

        // Refresh the issue panel to show new results
        vscode.commands.executeCommand('debugBot.refreshIssue', issueId.toString());

    } catch (error) {
        const errorMessage = error instanceof Error ? error.message : 'Unknown error';
        await showErrorMessage(`Failed to execute plan: ${errorMessage}`);
        
        // Record error event
        await Database.getInstance().insertDebugEventForIssue(
            issueId,
            'error',
            `Plan execution failed: ${errorMessage}`,
            JSON.stringify({ error: errorMessage })
        );
    }
}

export async function executeApprovedPlan(issueId: string): Promise<void> {
    try {
        const db = Database.getInstance();
        const issue = await db.getIssueById(BigInt(issueId));
        
        if (!issue) {
            await showErrorMessage('Issue not found');
            return;
        }

        // Check if there's an approved plan
        const debugEvents = await db.getDebugEvents(issue.id);
        const approvedPlanEvent = debugEvents.find(event => 
            event.eventType === 'plan_approved' && event.payload
        );

        if (!approvedPlanEvent) {
            await showErrorMessage('No approved plan found for this issue');
            return;
        }

        // Extract plan ID from the approval event
        let planId: string;
        try {
            const approvalData = JSON.parse(approvedPlanEvent.payload || '{}');
            planId = approvalData.planId || `plan_${issue.id}_${Date.now()}`;
        } catch {
            planId = `plan_${issue.id}_${Date.now()}`;
        }

        await executePlan(planId, issue.id);

    } catch (error) {
        const errorMessage = error instanceof Error ? error.message : 'Unknown error';
        await showErrorMessage(`Failed to execute approved plan: ${errorMessage}`);
    }
}

// Extension to Database class to support test run updates
declare module '../services/db' {
    interface Database {
        updateTestRun(id: bigint, updates: Partial<Omit<import('../types').TestRun, 'id'>>): Promise<boolean>;
    }
}