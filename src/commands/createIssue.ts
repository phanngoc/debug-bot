import * as vscode from 'vscode';
import { Issue } from '../types';
import { getCurrentFileContext, generateId, showInformationMessage, showErrorMessage, getDBPath, getCurrentGitCommit, getCurrentGitBranch } from '../util';
import { IssuesTreeProvider } from '../providers/IssuesTreeProvider';
import { DB } from '../services/db';

export async function createIssueCommand(issuesProvider: IssuesTreeProvider): Promise<void> {
    try {
        const title = await vscode.window.showInputBox({
            prompt: 'Enter issue title',
            placeHolder: 'Brief description of the debug issue',
            validateInput: (value: string) => {
                return value.trim().length === 0 ? 'Title cannot be empty' : null;
            }
        });

        if (!title) {
            return;
        }

        const description = await vscode.window.showInputBox({
            prompt: 'Enter issue description (optional)',
            placeHolder: 'Detailed description of the issue, steps to reproduce, etc.',
            ignoreFocusOut: true
        });

        const context = getCurrentFileContext();
        const currentCommit = await getCurrentGitCommit();
        const currentBranch = await getCurrentGitBranch();
        
        const issueData: Omit<Issue, 'id'> = {
            title: title.trim(),
            description: description?.trim() || '',
            status: 'open',
            createdAt: new Date(),
            updatedAt: new Date(),
            filePath: context.filePath,
            lineNumber: context.lineNumber,
            gitCommit: currentCommit || context.gitCommit,
            gitBranch: currentBranch || context.gitBranch,
            workspaceRoot: context.workspaceRoot,
            userId: undefined,
            repo: context.workspaceRoot ? context.workspaceRoot.split('/').pop() : undefined,
            branch: currentBranch || context.gitBranch,
            tags: undefined,
            severity: 'medium'
        };

        const db = new DB(getDBPath());
        await db.initialize();
        
        const issueId = await db.insertIssue(issueData);
        await db.close();
        
        const issue: Issue = {
            ...issueData,
            id: issueId
        };

        issuesProvider.addIssue(issue);
        
        await showInformationMessage(
            `Debug issue "${title}" created successfully!`,
            'Open Panel'
        ).then(selection => {
            if (selection === 'Open Panel') {
                vscode.commands.executeCommand('debugHistory.openIssuePanel', issue);
            }
        });

    } catch (error) {
        const errorMessage = error instanceof Error ? error.message : 'Unknown error occurred';
        await showErrorMessage(`Failed to create issue: ${errorMessage}`);
    }
}