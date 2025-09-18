import * as vscode from 'vscode';
import { ClaudeAgent } from '../services/claudeAgent';
import { DB } from '../services/db';
import { getDBPath } from '../util';
import { Issue, TestRun, FixHintsGenerationResult } from '../types';

export async function generateFixHints(issueId?: bigint, testRunId?: bigint): Promise<void> {
    try {
        const dbPath = getDBPath();
        const db = new DB(dbPath);
        await db.initialize();

        let issue: Issue | null = null;
        let testRun: TestRun | null = null;

        // If no parameters provided, try to get from active context
        if (!issueId && !testRunId) {
            // Could get from active webview panel or tree selection
            vscode.window.showErrorMessage('No issue or test run specified for fix hints generation');
            await db.close();
            return;
        }

        // Load issue
        if (issueId) {
            issue = await db.getIssueById(issueId);
            if (!issue) {
                vscode.window.showErrorMessage(`Issue with ID ${issueId} not found`);
                await db.close();
                return;
            }
        }

        // Load test run - either specified or get latest failed test run for the issue
        if (testRunId) {
            const testRuns = await db.getTestRuns(issueId!);
            testRun = testRuns.find(tr => tr.id === testRunId) || null;
        } else if (issue) {
            // Get the most recent failed test run for this issue
            const testRuns = await db.getTestRuns(issue.id);
            const failedRuns = testRuns.filter(tr => tr.status === 'failure' || tr.status === 'error');
            if (failedRuns.length > 0) {
                testRun = failedRuns.sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())[0];
            }
        }

        if (!testRun) {
            vscode.window.showErrorMessage('No failed test run found to generate fix hints from');
            await db.close();
            return;
        }

        if (!issue) {
            issue = await db.getIssueById(testRun.issueId);
            if (!issue) {
                vscode.window.showErrorMessage(`Issue with ID ${testRun.issueId} not found`);
                await db.close();
                return;
            }
        }

        // Show progress while generating hints
        await vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification,
            title: 'Generating fix hints',
            cancellable: true
        }, async (progress, cancellationToken) => {
            progress.report({ increment: 0, message: 'Analyzing test failure...' });

            // Create Claude agent and generate fix hints
            const claudeAgent = new ClaudeAgent();
            
            progress.report({ increment: 30, message: 'Calling Claude API...' });
            
            const hintsResult: FixHintsGenerationResult = await claudeAgent.generateFixHints(
                testRun!,
                issue!,
                cancellationToken
            );

            progress.report({ increment: 70, message: 'Storing fix hints...' });

            if (hintsResult.success && hintsResult.hints.length > 0) {
                // Store hint_generated event in database
                const hintsPayload = JSON.stringify({
                    hints: hintsResult.hints,
                    analysisDetails: hintsResult.analysisDetails,
                    testRunId: testRun!.id,
                    generatedAt: new Date().toISOString()
                });

                await db.insertDebugEventForIssue(
                    issue!.id,
                    'hint_generated',
                    `Generated ${hintsResult.hints.length} fix hints for failed test`,
                    hintsPayload
                );

                progress.report({ increment: 100, message: 'Fix hints generated successfully!' });

                // Show success message with hint count
                const hintTitles = hintsResult.hints.map(h => `• ${h.title}`).join('\n');
                const message = `Generated ${hintsResult.hints.length} fix hints:\n${hintTitles}`;
                
                const action = await vscode.window.showInformationMessage(
                    `Fix hints generated successfully! ${hintsResult.hints.length} hints available.`,
                    'View in Panel'
                );

                if (action === 'View in Panel') {
                    // Open the issue panel to show the hints
                    vscode.commands.executeCommand('debugHistory.openIssuePanel', issue);
                }

            } else {
                const errorMsg = hintsResult.error || 'Failed to generate fix hints - no actionable hints found';
                vscode.window.showErrorMessage(`Fix hints generation failed: ${errorMsg}`);
                
                // Still log the attempt
                await db.insertDebugEventForIssue(
                    issue!.id,
                    'hint_generated',
                    'Fix hints generation failed',
                    JSON.stringify({ error: errorMsg, testRunId: testRun!.id })
                );
            }
        });

        await db.close();

    } catch (error) {
        const errorMessage = `Failed to generate fix hints: ${error instanceof Error ? error.message : String(error)}`;
        console.error('generateFixHints error:', error);
        vscode.window.showErrorMessage(errorMessage);
    }
}

export async function generateFixHintsForIssue(issue: Issue): Promise<void> {
    await generateFixHints(issue.id);
}

export async function generateFixHintsForTestRun(testRun: TestRun): Promise<void> {
    await generateFixHints(testRun.issueId, testRun.id);
}

// Command that can be called from the command palette
export async function generateFixHintsCommand(): Promise<void> {
    try {
        const dbPath = getDBPath();
        const db = new DB(dbPath);
        await db.initialize();

        // Get all issues with failed test runs
        const issues = await db.getIssues();
        const issuesWithFailedTests = [];

        for (const issue of issues) {
            const testRuns = await db.getTestRuns(issue.id);
            const hasFailedTest = testRuns.some(tr => tr.status === 'failure' || tr.status === 'error');
            if (hasFailedTest) {
                issuesWithFailedTests.push(issue);
            }
        }

        await db.close();

        if (issuesWithFailedTests.length === 0) {
            vscode.window.showInformationMessage('No issues with failed tests found');
            return;
        }

        // Show quick pick to select issue
        const picks = issuesWithFailedTests.map(issue => ({
            label: issue.title,
            description: `Status: ${issue.status} | ${issue.description.substring(0, 50)}...`,
            issue
        }));

        const selected = await vscode.window.showQuickPick(picks, {
            placeHolder: 'Select an issue to generate fix hints for'
        });

        if (selected) {
            await generateFixHintsForIssue(selected.issue);
        }

    } catch (error) {
        const errorMessage = `Failed to show fix hints generation dialog: ${error instanceof Error ? error.message : String(error)}`;
        console.error('generateFixHintsCommand error:', error);
        vscode.window.showErrorMessage(errorMessage);
    }
}