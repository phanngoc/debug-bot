import * as vscode from 'vscode';
import { Issue, ReproducePlan } from '../types';
import { IssuePanel } from '../panels/IssuePanel';
import { DB } from '../services/db';
import { showErrorMessage } from '../util';

export async function openIssuePanelCommand(extensionPath: string, issueData?: Issue | { issue: Issue; plan?: ReproducePlan; showPlanPreview?: boolean }, db?: DB): Promise<void> {
    try {
        if (!issueData) {
            showErrorMessage('No issue provided to open panel');
            return;
        }

        IssuePanel.createOrShow(extensionPath, issueData, db);
        
    } catch (error) {
        const errorMessage = error instanceof Error ? error.message : 'Unknown error occurred';
        await showErrorMessage(`Failed to open issue panel: ${errorMessage}`);
    }
}