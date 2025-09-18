import * as vscode from 'vscode';
import { Issue, TestRun, ReproducePlan } from '../types';
import { generateId, showInformationMessage, showErrorMessage, buildGitContext, jsonReplacer } from '../util';
import { DB } from '../services/db';
import { ClaudeAgent } from '../services/claudeAgent';
import * as path from 'path';

export async function runReproduceCommand(db: DB, claudeAgent: ClaudeAgent): Promise<void> {
    try {
        // Get issues from database
        const issues = await db.getIssues();
        
        if (issues.length === 0) {
            await showInformationMessage(
                'No issues found. Create an issue first using "Debug Bot: Create Issue".',
                'OK'
            );
            return;
        }

        // Create quick pick items from issues
        const issueItems = issues.map(issue => ({
            label: issue.title,
            description: `${issue.status} - ${issue.filePath || 'No file'}${issue.lineNumber ? ':' + issue.lineNumber : ''}`,
            detail: issue.description,
            issue
        }));

        // Show issue selection
        const selectedItem = await vscode.window.showQuickPick(issueItems, {
            placeHolder: 'Select an issue to reproduce',
            matchOnDescription: true,
            matchOnDetail: true
        });

        if (!selectedItem) {
            return;
        }

        const issue = selectedItem.issue;
        const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
        
        if (!workspaceRoot) {
            await showErrorMessage('No workspace folder is open. Please open a workspace first.');
            return;
        }

        // Run the reproduction workflow with progress tracking
        await vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification,
            title: `Reproducing issue: ${issue.title}`,
            cancellable: true
        }, async (progress, token) => {
            try {
                progress.report({ increment: 0, message: 'Initializing reproduction workflow...' });

                if (token.isCancellationRequested) {
                    return;
                }

                // Store issue_created event if not already exists
                const existingEvents = await db.getDebugEvents(issue.id);
                const hasIssueCreatedEvent = existingEvents.some(event => event.eventType === 'issue_created');
                
                if (!hasIssueCreatedEvent) {
                    await db.insertDebugEventForIssue(
                        issue.id,
                        'issue_created',
                        `Issue "${issue.title}" selected for reproduction`
                    );
                }

                progress.report({ increment: 20, message: 'Extracting git context...' });

                if (token.isCancellationRequested) {
                    return;
                }

                // Extract git context for the issue
                let gitContext;
                try {
                    gitContext = await buildGitContext(workspaceRoot, issue.filePath);
                } catch (gitError) {
                    console.warn('Failed to extract git context:', gitError);
                    gitContext = {
                        commit: 'unknown',
                        branch: 'unknown'
                    };
                }

                progress.report({ increment: 40, message: 'Generating plan with Claude...' });

                if (token.isCancellationRequested) {
                    return;
                }

                // Generate reproduction plan using Claude
                const planResult = await claudeAgent.generatePlan(issue, workspaceRoot, token);

                if (!planResult.success || !planResult.plan) {
                    throw new Error(planResult.error || 'Failed to generate reproduction plan');
                }

                const plan = planResult.plan;

                progress.report({ increment: 70, message: 'Storing plan and events...' });

                if (token.isCancellationRequested) {
                    return;
                }

                // Store plan_generated event
                await db.insertDebugEventForIssue(
                    issue.id,
                    'plan_generated',
                    `Reproduction plan generated successfully with ${plan.steps.length} steps`,
                    JSON.stringify(plan, jsonReplacer)
                );

                progress.report({ increment: 90, message: 'Opening plan preview...' });

                if (token.isCancellationRequested) {
                    return;
                }

                // Open Issue Panel with the generated plan for preview
                await vscode.commands.executeCommand('debugHistory.openIssuePanel', {
                    issue,
                    plan,
                    showPlanPreview: true
                });

                progress.report({ increment: 100, message: 'Plan generation completed!' });

                // Show completion message with plan summary
                const planSummary = `Generated ${plan.steps.length} steps for ${plan.environment.baseUrl}`;
                await showInformationMessage(
                    `Reproduction plan generated for "${issue.title}"! ${planSummary}`,
                    'OK'
                );

            } catch (progressError) {
                // Store error event
                await db.insertDebugEventForIssue(
                    issue.id,
                    'error',
                    `Failed to generate reproduction plan: ${progressError instanceof Error ? progressError.message : String(progressError)}`
                );
                throw progressError;
            }
        });

    } catch (error) {
        const errorMessage = error instanceof Error ? error.message : 'Unknown error occurred';
        console.error('runReproduce error:', error);
        await showErrorMessage(`Failed to run reproduce: ${errorMessage}`);
    }
}