import * as vscode from 'vscode';
import { createIssueCommand } from './commands/createIssue';
import { runReproduceCommand } from './commands/runReproduce';
import { openIssuePanelCommand } from './commands/openIssuePanel';
import { executeApprovedPlan } from './commands/executePlan';
import { generateFixHintsCommand } from './commands/generateFixHints';
import { IssuesTreeProvider } from './providers/IssuesTreeProvider';
import { DB } from './services/db';
import { ClaudeAgent } from './services/claudeAgent';
import { RetryService } from './services/retryService';
import { SecretMaskingService } from './services/secretMaskingService';
import { TelemetryService } from './services/telemetryService';
import { getDBPath, showErrorMessage, showInformationMessage, getProductionConfig } from './util';

let _db: DB | undefined;
let _telemetryService: TelemetryService | undefined;
let _retryService: RetryService | undefined;
let _secretMaskingService: SecretMaskingService | undefined;

export async function activate(context: vscode.ExtensionContext) {
    console.log('Debug History extension is now active!');

    let db: DB;
    let claudeAgent: ClaudeAgent;
    let retryService: RetryService;
    let secretMaskingService: SecretMaskingService;
    let telemetryService: TelemetryService;

    try {
        // Initialize production services first
        const productionConfig = getProductionConfig();
        
        // Initialize Secret Masking Service
        secretMaskingService = new SecretMaskingService(productionConfig.secretMasking);
        _secretMaskingService = secretMaskingService;
        
        // Initialize Retry Service
        retryService = new RetryService(
            productionConfig.retryPolicy,
            {
                navigation: 30000,
                action: 10000,
                assertion: 5000,
                global: 60000,
                retryDelay: 1000
            }
        );
        _retryService = retryService;
        
        // Initialize Telemetry Service
        const extensionVersion = context.extension.packageJSON.version || '1.0.0';
        telemetryService = new TelemetryService(
            productionConfig,
            secretMaskingService,
            extensionVersion
        );
        _telemetryService = telemetryService;
        
        console.log('Production services initialized successfully');
        
        // Initialize SQLite database
        const dbPath = getDBPath(context.globalStorageUri.fsPath);
        db = new DB(dbPath);
        await db.initialize();
        _db = db; // Store for cleanup in deactivate
        
        console.log('SQLite database initialized successfully at:', dbPath);
    } catch (error) {
        const errorMessage = error instanceof Error ? error.message : 'Unknown error';
        telemetryService?.trackError(error as Error, {
            operation: 'extension_activation',
            phase: 'database_initialization'
        });
        await showErrorMessage(`Failed to initialize database: ${errorMessage}`);
        return;
    }

    try {
        // Initialize Claude Agent
        claudeAgent = new ClaudeAgent();
        
        // Validate Claude configuration
        const config = claudeAgent.getConfig();
        if (!config.apiKey) {
            await showInformationMessage(
                'Claude API key not configured. Please set debugHistory.claudeApiKey in VS Code settings to enable plan generation.',
                'Open Settings'
            ).then(selection => {
                if (selection === 'Open Settings') {
                    vscode.commands.executeCommand('workbench.action.openSettings', 'debugHistory.claudeApiKey');
                }
            });
        }
        
        console.log('Claude Agent initialized successfully');
        
        // Track successful extension activation
        telemetryService.trackUsage('extension', 'activated', {
            hasClaudeApiKey: !!config.apiKey,
            version: context.extension.packageJSON.version
        });
        
    } catch (error) {
        const errorMessage = error instanceof Error ? error.message : 'Unknown error';
        telemetryService?.trackError(error as Error, {
            operation: 'extension_activation',
            phase: 'claude_agent_initialization'
        });
        await showErrorMessage(`Failed to initialize Claude Agent: ${errorMessage}`);
        return;
    }

    const issuesProvider = new IssuesTreeProvider();
    vscode.window.registerTreeDataProvider('debugIssues', issuesProvider);

    const createIssueDisposable = vscode.commands.registerCommand(
        'debugHistory.createIssue',
        () => createIssueCommand(issuesProvider)
    );

    const runReproduceDisposable = vscode.commands.registerCommand(
        'debugHistory.runReproduce',
        () => runReproduceCommand(db, claudeAgent)
    );

    const openIssuePanelDisposable = vscode.commands.registerCommand(
        'debugHistory.openIssuePanel',
        (issueData) => openIssuePanelCommand(context.extensionPath, issueData, db)
    );

    const refreshIssuesDisposable = vscode.commands.registerCommand(
        'debugHistory.refreshIssues',
        () => issuesProvider.loadIssuesFromDatabase()
    );

    const executePlanDisposable = vscode.commands.registerCommand(
        'debugHistory.executePlan',
        (issueId: string) => executeApprovedPlan(issueId)
    );

    const refreshIssueDisposable = vscode.commands.registerCommand(
        'debugHistory.refreshIssue',
        async (issueId: string) => {
            // Refresh a specific issue panel if it's open
            const { IssuePanel } = await import('./panels/IssuePanel');
            if (IssuePanel.currentPanel) {
                await IssuePanel.currentPanel.refreshIssue();
            }
        }
    );

    const generateFixHintsDisposable = vscode.commands.registerCommand(
        'debugHistory.generateFixHints',
        () => generateFixHintsCommand()
    );

    const filterIssuesDisposable = vscode.commands.registerCommand(
        'debugHistory.filterIssues',
        () => issuesProvider.showFilterDialog()
    );

    const clearFiltersDisposable = vscode.commands.registerCommand(
        'debugHistory.clearFilters',
        () => {
            issuesProvider.clearFilters();
            vscode.window.showInformationMessage('Issue filters cleared');
        }
    );

    context.subscriptions.push(
        createIssueDisposable,
        runReproduceDisposable,
        openIssuePanelDisposable,
        refreshIssuesDisposable,
        executePlanDisposable,
        refreshIssueDisposable,
        generateFixHintsDisposable,
        filterIssuesDisposable,
        clearFiltersDisposable
    );
}

export function deactivate() {
    console.log('Debug History extension is now deactivated.');
    
    // Track extension deactivation
    if (_telemetryService) {
        _telemetryService.trackUsage('extension', 'deactivated', {
            sessionDuration: _telemetryService.getSessionStatistics().sessionDuration
        });
        
        // Flush any remaining telemetry data
        _telemetryService.dispose();
        _telemetryService = undefined;
    }
    
    // Clean up database connection
    if (_db) {
        _db.close().catch(error => {
            console.error('Error closing database connection:', error);
        });
        _db = undefined;
    }
    
    // Clean up production services
    _retryService = undefined;
    _secretMaskingService = undefined;
}