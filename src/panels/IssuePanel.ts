import * as vscode from 'vscode';
import * as path from 'path';
import { Issue, MessageFromWebview, MessageToWebview, ReproducePlan, DebugEvent, TestRun, Artifact, FixHint, EnhancedTimelineEvent } from '../types';
import { formatDate, formatPlanForDisplay, serializeIssueForWebview, serializePlanForWebview, openTraceViewer, downloadArtifact, getArtifactIcon, formatFileSize, formatTestExecutionTime, getTestExecutionStatusIcon, createEnhancedTimelineEvent, formatFixHintForDisplay } from '../util';
import { DB } from '../services/db';
import { executeApprovedPlan } from '../commands/executePlan';
import { generateFixHints } from '../commands/generateFixHints';

export class IssuePanel {
    public static currentPanel: IssuePanel | undefined;
    public static readonly viewType = 'debugIssuePanel';

    private readonly _panel: vscode.WebviewPanel;
    private readonly _extensionPath: string;
    private _disposables: vscode.Disposable[] = [];
    private _issue: Issue;
    private _plan?: ReproducePlan;
    private _showPlanPreview: boolean = false;
    private _db?: DB;
    private _testRuns: TestRun[] = [];
    private _artifacts: Map<bigint, Artifact[]> = new Map();
    private _fixHints: FixHint[] = [];
    private _enhancedTimeline: EnhancedTimelineEvent[] = [];

    public static createOrShow(extensionPath: string, issueData: Issue | { issue: Issue; plan?: ReproducePlan; showPlanPreview?: boolean }, db?: DB) {
        const column = vscode.window.activeTextEditor
            ? vscode.window.activeTextEditor.viewColumn
            : undefined;

        let issue: Issue;
        let plan: ReproducePlan | undefined;
        let showPlanPreview: boolean = false;

        if ('id' in issueData) {
            // Old format - just an Issue
            issue = issueData;
        } else {
            // New format - object with issue, plan, and showPlanPreview
            issue = issueData.issue;
            plan = issueData.plan;
            showPlanPreview = issueData.showPlanPreview || false;
        }

        if (IssuePanel.currentPanel) {
            IssuePanel.currentPanel._issue = issue;
            IssuePanel.currentPanel._plan = plan;
            IssuePanel.currentPanel._showPlanPreview = showPlanPreview;
            IssuePanel.currentPanel._db = db;
            IssuePanel.currentPanel._panel.reveal(column);
            IssuePanel.currentPanel._updateWebview();
            return;
        }

        const panel = vscode.window.createWebviewPanel(
            IssuePanel.viewType,
            `Debug Issue: ${issue.title}`,
            column || vscode.ViewColumn.One,
            {
                enableScripts: true,
                localResourceRoots: [
                    vscode.Uri.file(path.join(extensionPath, 'media'))
                ]
            }
        );

        IssuePanel.currentPanel = new IssuePanel(panel, extensionPath, issue, plan, showPlanPreview, db);
    }

    private constructor(panel: vscode.WebviewPanel, extensionPath: string, issue: Issue, plan?: ReproducePlan, showPlanPreview?: boolean, db?: DB) {
        this._panel = panel;
        this._extensionPath = extensionPath;
        this._issue = issue;
        this._plan = plan;
        this._showPlanPreview = showPlanPreview || false;
        this._db = db;

        this._updateWebview();

        this._panel.onDidDispose(() => this.dispose(), null, this._disposables);

        this._panel.webview.onDidReceiveMessage(
            (message: MessageFromWebview) => {
                this._handleWebviewMessage(message);
            },
            null,
            this._disposables
        );
    }

    private async _updateWebview() {
        this._panel.title = `Debug Issue: ${this._issue.title}`;
        this._panel.webview.html = this._getHtmlForWebview();
        
        // Send initial issue data
        this._postMessage({
            command: 'updateIssue',
            data: serializeIssueForWebview(this._issue)
        });
        
        // Load and send enhanced timeline data
        await this._loadEnhancedTimeline();
        this._postMessage({
            command: 'updateTimeline',
            data: this._enhancedTimeline.map(event => this._serializeTimelineEventForWebview(event))
        });

        // Load and send fix hints
        await this._loadFixHints();
        this._postMessage({
            command: 'updateFixHints',
            data: this._fixHints.map(hint => this._serializeFixHintForWebview(hint))
        });
        
        // Send plan data if available
        if (this._plan) {
            this._postMessage({
                command: 'showPlan',
                data: {
                    plan: serializePlanForWebview(this._plan),
                    showPreview: this._showPlanPreview
                }
            });
        }
        
        // Load and send test execution data
        await this._loadTestExecutionData();
        this._postMessage({
            command: 'updateTestRuns',
            data: this._testRuns.map(run => this._serializeTestRunForWebview(run))
        });
        
        // Send artifacts data
        const allArtifacts: any[] = [];
        for (const [testRunId, artifacts] of this._artifacts) {
            allArtifacts.push({
                testRunId: testRunId.toString(),
                artifacts: artifacts.map(artifact => this._serializeArtifactForWebview(artifact))
            });
        }
        this._postMessage({
            command: 'updateArtifacts',
            data: allArtifacts
        });
    }

    private _handleWebviewMessage(message: MessageFromWebview) {
        switch (message.command) {
            case 'ready':
                // Webview is ready, send initial data
                this._updateWebview();
                break;
                
            case 'reproduce':
                vscode.commands.executeCommand('debugHistory.runReproduce');
                break;
                
            case 'edit':
                this._editIssue();
                break;
                
            case 'close':
                this._toggleIssueStatus();
                break;
                
            case 'approvePlan':
                this._handlePlanApproval();
                break;
                
            case 'rejectPlan':
                this._handlePlanRejection(message.data?.reason);
                break;
                
            case 'regeneratePlan':
                this._handlePlanRegeneration();
                break;
                
            case 'executePlan':
                this._handleExecutePlan();
                break;
                
            case 'openTrace':
                this._handleOpenTrace(message.data?.tracePath);
                break;
                
            case 'downloadArtifact':
                this._handleDownloadArtifact(message.data?.artifactPath);
                break;
                
            case 'refreshTestRuns':
                this._handleRefreshTestRuns();
                break;

            case 'generateFixHints':
                this._handleGenerateFixHints(message.data?.testRunId);
                break;

            case 'applyFixHint':
                this._handleApplyFixHint(message.data?.hintId);
                break;

            case 'toggleTimelineEvent':
                this._handleToggleTimelineEvent(message.data?.eventId);
                break;
        }
    }

    private async _editIssue() {
        const newTitle = await vscode.window.showInputBox({
            prompt: 'Edit issue title',
            value: this._issue.title
        });

        if (newTitle && newTitle !== this._issue.title) {
            this._issue.title = newTitle;
            this._issue.updatedAt = new Date();
            this._updateWebview();
        }
    }

    private _toggleIssueStatus() {
        if (this._issue.status === 'closed') {
            this._issue.status = 'open';
        } else {
            this._issue.status = 'closed';
        }
        this._issue.updatedAt = new Date();
        this._updateWebview();
    }

    private async _getTimelineEventsFromDB(): Promise<any[]> {
        if (!this._db) {
            return this._getMockTimelineEvents();
        }
        
        try {
            const debugEvents = await this._db.getDebugEvents(this._issue.id);
            
            const timelineEvents = debugEvents.map(event => ({
                type: this._formatEventType(event.eventType),
                message: event.message,
                timestamp: event.timestamp,
                details: event.payload ? this._formatEventPayload(event.payload) : undefined
            }));
            
            // Add the initial creation event if not present
            const hasCreatedEvent = debugEvents.some(event => event.eventType === 'issue_created');
            if (!hasCreatedEvent) {
                timelineEvents.unshift({
                    type: 'Created',
                    message: 'Issue was created',
                    timestamp: this._issue.createdAt,
                    details: `File: ${this._issue.filePath || 'Unknown'}, Line: ${this._issue.lineNumber || 'Unknown'}`
                });
            }
            
            return timelineEvents.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
        } catch (error) {
            console.error('Failed to load timeline events from database:', error);
            return this._getMockTimelineEvents();
        }
    }

    private _getMockTimelineEvents() {
        return [
            {
                type: 'Created',
                message: 'Issue was created',
                timestamp: this._issue.createdAt,
                details: `File: ${this._issue.filePath || 'Unknown'}, Line: ${this._issue.lineNumber || 'Unknown'}`
            },
            {
                type: 'Status Update',
                message: `Status changed to ${this._issue.status}`,
                timestamp: this._issue.updatedAt
            }
        ];
    }
    
    private _formatEventType(eventType: string): string {
        const typeMap: { [key: string]: string } = {
            'issue_created': 'Created',
            'plan_generated': 'Plan Generated',
            'plan_approved': 'Plan Approved',
            'plan_rejected': 'Plan Rejected',
            'run_started': 'Execution Started',
            'run_finished': 'Execution Completed',
            'hint_generated': 'Hint Generated',
            'error': 'Error',
            'step': 'Step',
            'assertion': 'Assertion',
            'info': 'Info'
        };
        
        return typeMap[eventType] || eventType;
    }
    
    private _formatEventPayload(payload: string): string | undefined {
        try {
            const data = JSON.parse(payload);
            if (data.steps) {
                return `Plan with ${data.steps.length} steps for ${data.environment?.baseUrl || 'unknown URL'}`;
            }
            return payload;
        } catch {
            return payload;
        }
    }
    
    private async _handlePlanApproval() {
        if (!this._plan || !this._db) {
            return;
        }
        
        try {
            await this._db.insertDebugEventForIssue(
                this._issue.id,
                'plan_approved',
                `Reproduction plan "${this._plan.title}" was approved for execution`
            );
            
            this._showPlanPreview = false;
            
            this._postMessage({
                command: 'planApproved',
                data: { plan: serializePlanForWebview(this._plan) }
            });
            
            await this._updateWebview();
            
            vscode.window.showInformationMessage(
                `Plan "${this._plan.title}" approved! Ready for execution in Phase 3.`,
                'OK'
            );
        } catch (error) {
            console.error('Failed to approve plan:', error);
            vscode.window.showErrorMessage('Failed to approve plan');
        }
    }
    
    private async _handlePlanRejection(reason?: string) {
        if (!this._plan || !this._db) {
            return;
        }
        
        try {
            const rejectionMessage = `Reproduction plan "${this._plan.title}" was rejected${reason ? `: ${reason}` : ''}`;
            
            await this._db.insertDebugEventForIssue(
                this._issue.id,
                'plan_rejected',
                rejectionMessage
            );
            
            this._plan = undefined;
            this._showPlanPreview = false;
            
            this._postMessage({
                command: 'planRejected',
                data: { reason }
            });
            
            await this._updateWebview();
            
            vscode.window.showInformationMessage(
                'Plan rejected. You can generate a new plan using "Run Reproduce" command.',
                'OK'
            );
        } catch (error) {
            console.error('Failed to reject plan:', error);
            vscode.window.showErrorMessage('Failed to reject plan');
        }
    }
    
    private _handlePlanRegeneration() {
        this._plan = undefined;
        this._showPlanPreview = false;
        
        vscode.commands.executeCommand('debugHistory.runReproduce');
    }

    private _postMessage(message: MessageToWebview) {
        this._panel.webview.postMessage(message);
    }

    private _getHtmlForWebview(): string {
        const mediaPath = vscode.Uri.file(path.join(this._extensionPath, 'media'));
        const mediaUri = this._panel.webview.asWebviewUri(mediaPath);

        const htmlPath = path.join(this._extensionPath, 'media', 'panel.html');
        const htmlUri = vscode.Uri.file(htmlPath);
        const htmlContent = require('fs').readFileSync(htmlUri.fsPath, 'utf8');

        // Replace resource paths
        return htmlContent.replace(/src="panel\.js"/g, `src="${mediaUri}/panel.js"`);
    }
    
    public updatePlan(plan: ReproducePlan, showPreview: boolean = true) {
        this._plan = plan;
        this._showPlanPreview = showPreview;
        
        this._postMessage({
            command: 'showPlan',
            data: {
                plan: serializePlanForWebview(this._plan),
                showPreview: this._showPlanPreview
            }
        });
    }
    
    public getPlan(): ReproducePlan | undefined {
        return this._plan;
    }
    
    private async _loadTestExecutionData(): Promise<void> {
        if (!this._db) {
            return;
        }
        
        try {
            // Load test runs for this issue
            this._testRuns = await this._db.getTestRuns(this._issue.id);
            
            // Load artifacts for each test run
            this._artifacts.clear();
            for (const testRun of this._testRuns) {
                const artifacts = await this._db.getArtifacts(testRun.id);
                this._artifacts.set(testRun.id, artifacts);
            }
        } catch (error) {
            console.error('Failed to load test execution data:', error);
        }
    }
    
    private _serializeTestRunForWebview(testRun: TestRun): any {
        return {
            id: testRun.id.toString(),
            issueId: testRun.issueId.toString(),
            status: testRun.status,
            startedAt: testRun.startedAt.toISOString(),
            completedAt: testRun.completedAt?.toISOString(),
            claudeSessionId: testRun.claudeSessionId,
            playwrightTrace: testRun.playwrightTrace,
            errorMessage: testRun.errorMessage,
            output: testRun.output,
            runner: testRun.runner,
            plan: testRun.plan,
            command: testRun.command,
            result: testRun.result,
            duration_ms: testRun.duration_ms,
            stdout: testRun.stdout,
            stderr: testRun.stderr,
            statusIcon: getTestExecutionStatusIcon(testRun.status),
            durationFormatted: testRun.duration_ms ? formatTestExecutionTime(testRun.duration_ms) : undefined
        };
    }
    
    private _serializeArtifactForWebview(artifact: Artifact): any {
        return {
            id: artifact.id.toString(),
            testRunId: artifact.testRunId.toString(),
            type: artifact.type,
            filePath: artifact.filePath,
            description: artifact.description,
            createdAt: artifact.createdAt.toISOString(),
            kind: artifact.kind,
            path: artifact.path,
            size_bytes: artifact.size_bytes,
            meta: artifact.meta,
            icon: getArtifactIcon(artifact.type),
            sizeFormatted: artifact.size_bytes ? formatFileSize(artifact.size_bytes) : undefined
        };
    }
    
    private async _handleExecutePlan(): Promise<void> {
        try {
            if (!this._plan) {
                vscode.window.showErrorMessage('No plan available to execute');
                return;
            }
            
            // Execute the approved plan
            await executeApprovedPlan(this._issue.id.toString());
            
            // Refresh the panel to show new test results
            await this._updateWebview();
            
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            vscode.window.showErrorMessage(`Failed to execute plan: ${message}`);
        }
    }
    
    private async _handleOpenTrace(tracePath: string): Promise<void> {
        if (!tracePath) {
            vscode.window.showErrorMessage('No trace path provided');
            return;
        }
        
        await openTraceViewer(tracePath);
    }
    
    private async _handleDownloadArtifact(artifactPath: string): Promise<void> {
        if (!artifactPath) {
            vscode.window.showErrorMessage('No artifact path provided');
            return;
        }
        
        await downloadArtifact(artifactPath);
    }
    
    private async _handleRefreshTestRuns(): Promise<void> {
        await this._loadTestExecutionData();
        this._postMessage({
            command: 'updateTestRuns',
            data: this._testRuns.map(run => this._serializeTestRunForWebview(run))
        });
        
        // Update artifacts
        const allArtifacts: any[] = [];
        for (const [testRunId, artifacts] of this._artifacts) {
            allArtifacts.push({
                testRunId: testRunId.toString(),
                artifacts: artifacts.map(artifact => this._serializeArtifactForWebview(artifact))
            });
        }
        this._postMessage({
            command: 'updateArtifacts',
            data: allArtifacts
        });
    }
    
    public async refreshIssue(): Promise<void> {
        if (this._db) {
            const updatedIssue = await this._db.getIssueById(this._issue.id);
            if (updatedIssue) {
                this._issue = updatedIssue;
            }
        }
        await this._updateWebview();
    }

    // Enhanced timeline and fix hints methods
    private async _loadEnhancedTimeline(): Promise<void> {
        if (!this._db) {
            this._enhancedTimeline = [];
            return;
        }

        try {
            const debugEvents = await this._db.getDebugEvents(this._issue.id);
            this._enhancedTimeline = debugEvents.map(event => createEnhancedTimelineEvent(event));
            
            // Add the initial creation event if not present
            const hasCreatedEvent = debugEvents.some(event => event.eventType === 'issue_created');
            if (!hasCreatedEvent) {
                const createdEvent: DebugEvent = {
                    id: BigInt(0),
                    issueId: this._issue.id,
                    timestamp: this._issue.createdAt,
                    eventType: 'issue_created',
                    message: 'Issue was created',
                    payload: JSON.stringify({
                        file: this._issue.filePath || 'Unknown',
                        line: this._issue.lineNumber || 'Unknown'
                    })
                };
                this._enhancedTimeline.unshift(createEnhancedTimelineEvent(createdEvent));
            }
            
            // Sort by timestamp
            this._enhancedTimeline.sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());
        } catch (error) {
            console.error('Failed to load enhanced timeline:', error);
            this._enhancedTimeline = [];
        }
    }

    private async _loadFixHints(): Promise<void> {
        if (!this._db) {
            this._fixHints = [];
            return;
        }

        try {
            const debugEvents = await this._db.getDebugEvents(this._issue.id);
            const hintEvents = debugEvents.filter(event => event.eventType === 'hint_generated');
            
            this._fixHints = [];
            for (const event of hintEvents) {
                if (event.payload) {
                    try {
                        const payload = JSON.parse(event.payload);
                        if (payload.hints && Array.isArray(payload.hints)) {
                            this._fixHints.push(...payload.hints);
                        }
                    } catch (parseError) {
                        console.error('Failed to parse fix hints payload:', parseError);
                    }
                }
            }
        } catch (error) {
            console.error('Failed to load fix hints:', error);
            this._fixHints = [];
        }
    }

    private _serializeTimelineEventForWebview(event: EnhancedTimelineEvent): any {
        return {
            id: event.id.toString(),
            eventType: event.eventType,
            message: event.message,
            timestamp: event.timestamp.toISOString(),
            category: event.category,
            icon: event.icon,
            severity: event.severity,
            expanded: event.expanded || false,
            relatedArtifacts: event.relatedArtifacts || [],
            stackTrace: event.stackTrace,
            sourceLocation: event.sourceLocation,
            payload: event.payload
        };
    }

    private _serializeFixHintForWebview(hint: FixHint): any {
        return {
            id: hint.id,
            title: hint.title,
            description: hint.description,
            actionText: hint.actionText,
            priority: hint.priority,
            category: hint.category,
            confidence: hint.confidence,
            recommendation: hint.recommendation,
            formatted: formatFixHintForDisplay(hint)
        };
    }

    private async _handleGenerateFixHints(testRunId?: string): Promise<void> {
        try {
            let targetTestRunId: bigint | undefined;
            
            if (testRunId) {
                targetTestRunId = BigInt(testRunId);
            } else {
                // Find the most recent failed test run
                const failedRuns = this._testRuns.filter(tr => tr.status === 'failure' || tr.status === 'error');
                if (failedRuns.length === 0) {
                    vscode.window.showErrorMessage('No failed test runs found to generate fix hints from');
                    return;
                }
                targetTestRunId = failedRuns.sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())[0].id;
            }

            await generateFixHints(this._issue.id, targetTestRunId);
            
            // Refresh fix hints and timeline
            await this._loadFixHints();
            await this._loadEnhancedTimeline();
            
            // Update webview
            this._postMessage({
                command: 'updateFixHints',
                data: this._fixHints.map(hint => this._serializeFixHintForWebview(hint))
            });
            
            this._postMessage({
                command: 'updateTimeline',
                data: this._enhancedTimeline.map(event => this._serializeTimelineEventForWebview(event))
            });
            
        } catch (error) {
            console.error('Failed to generate fix hints:', error);
            vscode.window.showErrorMessage(`Failed to generate fix hints: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    private async _handleApplyFixHint(hintId: string): Promise<void> {
        const hint = this._fixHints.find(h => h.id === hintId);
        if (!hint) {
            vscode.window.showErrorMessage('Fix hint not found');
            return;
        }

        // Show the fix hint recommendation in a more detailed format
        const action = await vscode.window.showInformationMessage(
            `Apply Fix Hint: ${hint.title}`,
            {
                modal: true,
                detail: `${hint.description}\n\nRecommendation:\n${hint.recommendation}\n\nConfidence: ${Math.round(hint.confidence * 100)}%`
            },
            'Copy to Clipboard',
            'Open File',
            'Close'
        );

        switch (action) {
            case 'Copy to Clipboard':
                await vscode.env.clipboard.writeText(`${hint.title}\n\n${hint.recommendation}`);
                vscode.window.showInformationMessage('Fix hint copied to clipboard');
                break;
                
            case 'Open File':
                if (this._issue.filePath) {
                    try {
                        const document = await vscode.workspace.openTextDocument(this._issue.filePath);
                        const editor = await vscode.window.showTextDocument(document);
                        
                        if (this._issue.lineNumber) {
                            const position = new vscode.Position(Math.max(0, this._issue.lineNumber - 1), 0);
                            editor.selection = new vscode.Selection(position, position);
                            editor.revealRange(new vscode.Range(position, position));
                        }
                    } catch (error) {
                        vscode.window.showErrorMessage(`Failed to open file: ${error instanceof Error ? error.message : String(error)}`);
                    }
                } else {
                    vscode.window.showErrorMessage('No file path associated with this issue');
                }
                break;
        }
    }

    private _handleToggleTimelineEvent(eventId: string): void {
        const event = this._enhancedTimeline.find(e => e.id.toString() === eventId);
        if (event) {
            event.expanded = !event.expanded;
            
            // Update the webview with the changed event
            this._postMessage({
                command: 'updateTimeline',
                data: this._enhancedTimeline.map(event => this._serializeTimelineEventForWebview(event))
            });
        }
    }

    public dispose() {
        IssuePanel.currentPanel = undefined;

        this._panel.dispose();

        while (this._disposables.length) {
            const x = this._disposables.pop();
            if (x) {
                x.dispose();
            }
        }
    }
}