import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { WorkspaceContext, MCPConfig, Issue, ReproducePlan, Artifact, TraceViewerConfig, FixHint, IssueFilter, StatusBadgeConfig, DebugEvent, EnhancedTimelineEvent, ProductionConfig, RetryPolicy, SecretMaskingConfig } from './types';
import { spawn } from 'child_process';
import { DB } from './services/db';

export function getCurrentFileContext(): WorkspaceContext {
    const editor = vscode.window.activeTextEditor;
    const workspaceRoot = getWorkspaceRoot();
    
    if (!editor) {
        return {
            workspaceRoot
        };
    }

    const document = editor.document;
    const selection = editor.selection;
    
    return {
        filePath: document.fileName,
        lineNumber: selection.active.line + 1,
        selectedText: document.getText(selection) || undefined,
        workspaceRoot,
        gitCommit: undefined,
        gitBranch: undefined
    };
}

export function getWorkspaceRoot(): string | undefined {
    const workspaceFolders = vscode.workspace.workspaceFolders;
    return workspaceFolders ? workspaceFolders[0].uri.fsPath : undefined;
}

export function getRelativeFilePath(filePath: string): string {
    const workspaceRoot = getWorkspaceRoot();
    if (!workspaceRoot) {
        return filePath;
    }
    return path.relative(workspaceRoot, filePath);
}

export function getMCPConfig(): MCPConfig {
    const config = vscode.workspace.getConfiguration('debugHistory');
    
    return {
        endpoints: config.get('mcpEndpoints', {
            mysql: 'mysql://localhost:3306/debug_history',
            playwright: 'http://localhost:3001'
        }),
        baseUrl: config.get('baseUrl', 'http://localhost:3000'),
        claudeApiKey: config.get('claudeApiKey', '')
    };
}

export function showErrorMessage(message: string, ...items: string[]): Promise<string | undefined> {
    return vscode.window.showErrorMessage(message, ...items);
}

export function showInformationMessage(message: string, ...items: string[]): Promise<string | undefined> {
    return vscode.window.showInformationMessage(message, ...items);
}

export function showWarningMessage(message: string, ...items: string[]): Promise<string | undefined> {
    return vscode.window.showWarningMessage(message, ...items);
}

export function generateId(): string {
    return Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);
}

export function formatDate(date: Date): string {
    return date.toLocaleString();
}

export function isValidUrl(url: string): boolean {
    try {
        new URL(url);
        return true;
    } catch {
        return false;
    }
}

export function getDBPath(globalStoragePath?: string): string {
    const storagePath = globalStoragePath || process.env.VSCODE_EXTENSION_STORAGE_PATH || './storage';
    return path.join(storagePath, 'debug_history.db');
}

export function validateMCPEndpoint(endpoint: string): boolean {
    if (!endpoint) {
        return false;
    }
    
    // Check for MySQL connection string format
    if (endpoint.startsWith('mysql://')) {
        try {
            new URL(endpoint);
            return true;
        } catch {
            return false;
        }
    }
    
    // Check for HTTP/HTTPS URL format (Playwright)
    if (endpoint.startsWith('http://') || endpoint.startsWith('https://')) {
        return isValidUrl(endpoint);
    }
    
    return false;
}

export async function getCurrentGitCommit(workspaceRoot?: string): Promise<string | undefined> {
    try {
        const root = workspaceRoot || getWorkspaceRoot();
        if (!root) {
            return undefined;
        }
        
        return new Promise((resolve) => {
            const git = spawn('git', ['rev-parse', 'HEAD'], { cwd: root });
            let output = '';
            
            git.stdout.on('data', (data) => {
                output += data.toString();
            });
            
            git.on('close', (code) => {
                if (code === 0) {
                    resolve(output.trim());
                } else {
                    resolve(undefined);
                }
            });
            
            git.on('error', () => {
                resolve(undefined);
            });
        });
    } catch {
        return undefined;
    }
}

export async function getCurrentGitBranch(workspaceRoot?: string): Promise<string | undefined> {
    try {
        const root = workspaceRoot || getWorkspaceRoot();
        if (!root) {
            return undefined;
        }
        
        return new Promise((resolve) => {
            const git = spawn('git', ['branch', '--show-current'], { cwd: root });
            let output = '';
            
            git.stdout.on('data', (data) => {
                output += data.toString();
            });
            
            git.on('close', (code) => {
                if (code === 0) {
                    resolve(output.trim());
                } else {
                    resolve(undefined);
                }
            });
            
            git.on('error', () => {
                resolve(undefined);
            });
        });
    } catch {
        return undefined;
    }
}

export async function buildGitContext(workspaceRoot: string, filePath?: string): Promise<{ commit: string; branch: string }> {
    const [commit, branch] = await Promise.all([
        getCurrentGitCommit(workspaceRoot),
        getCurrentGitBranch(workspaceRoot)
    ]);
    
    return {
        commit: commit || 'unknown',
        branch: branch || 'unknown'
    };
}

export async function buildFileContext(filePath?: string, lineNumber?: number): Promise<Array<{ path: string; content: string; lineStart?: number; lineEnd?: number }>> {
    if (!filePath || !fs.existsSync(filePath)) {
        return [];
    }
    
    try {
        const content = fs.readFileSync(filePath, 'utf8');
        const lines = content.split('\n');
        
        if (lineNumber && lineNumber > 0 && lineNumber <= lines.length) {
            // Return context around the specified line (10 lines before and after)
            const contextSize = 10;
            const startLine = Math.max(1, lineNumber - contextSize);
            const endLine = Math.min(lines.length, lineNumber + contextSize);
            
            const contextLines = lines.slice(startLine - 1, endLine);
            const contextContent = contextLines.join('\n');
            
            return [{
                path: filePath,
                content: contextContent,
                lineStart: startLine,
                lineEnd: endLine
            }];
        } else {
            // Return first 50 lines of the file if no specific line number
            const previewLines = lines.slice(0, 50);
            const previewContent = previewLines.join('\n');
            
            return [{
                path: filePath,
                content: previewContent,
                lineStart: 1,
                lineEnd: Math.min(50, lines.length)
            }];
        }
    } catch (error) {
        console.warn('Failed to read file context:', filePath, error);
        return [];
    }
}

export function validatePlanJson(plan: ReproducePlan): { valid: boolean; error?: string } {
    try {
        // Check required fields
        if (!plan.id || typeof plan.id !== 'string') {
            return { valid: false, error: 'Plan must have a valid id' };
        }
        
        if (!plan.title || typeof plan.title !== 'string') {
            return { valid: false, error: 'Plan must have a valid title' };
        }
        
        if (!plan.description || typeof plan.description !== 'string') {
            return { valid: false, error: 'Plan must have a valid description' };
        }
        
        if (!plan.environment || typeof plan.environment !== 'object') {
            return { valid: false, error: 'Plan must have a valid environment configuration' };
        }
        
        if (!plan.environment.baseUrl || typeof plan.environment.baseUrl !== 'string') {
            return { valid: false, error: 'Plan environment must have a valid baseUrl' };
        }
        
        if (!Array.isArray(plan.steps)) {
            return { valid: false, error: 'Plan must have a valid steps array' };
        }
        
        // Check steps
        for (let i = 0; i < plan.steps.length; i++) {
            const step = plan.steps[i];
            
            if (!step.type || typeof step.type !== 'string') {
                return { valid: false, error: `Step ${i + 1} must have a valid type` };
            }
            
            if (!step.description || typeof step.description !== 'string') {
                return { valid: false, error: `Step ${i + 1} must have a valid description` };
            }
            
            const validTypes = ['navigate', 'click', 'type', 'wait', 'assertion', 'custom'];
            if (!validTypes.includes(step.type)) {
                return { valid: false, error: `Step ${i + 1} has invalid type: ${step.type}. Must be one of: ${validTypes.join(', ')}` };
            }
        }
        
        if (!plan.expectedOutcome || typeof plan.expectedOutcome !== 'string') {
            return { valid: false, error: 'Plan must have a valid expectedOutcome' };
        }
        
        if (!plan.metadata || typeof plan.metadata !== 'object') {
            return { valid: false, error: 'Plan must have valid metadata' };
        }
        
        return { valid: true };
        
    } catch (error) {
        return { valid: false, error: `Plan validation error: ${error instanceof Error ? error.message : String(error)}` };
    }
}

export function convertBigIntToString(value: bigint): string {
    return value.toString();
}

export function convertStringToBigInt(value: string): bigint {
    return BigInt(value);
}

export function serializeIssueForJSON(issue: Issue): any {
    return {
        ...issue,
        id: issue.id.toString(),
        createdAt: issue.createdAt.toISOString(),
        updatedAt: issue.updatedAt.toISOString()
    };
}

export function deserializeIssueFromJSON(data: any): Issue {
    return {
        ...data,
        id: BigInt(data.id),
        createdAt: new Date(data.createdAt),
        updatedAt: new Date(data.updatedAt)
    };
}

export function buildIssuePromptContext(issue: Issue, gitContext?: { commit: string; branch: string }, fileContext?: Array<{ path: string; content: string; lineStart?: number; lineEnd?: number }>): string {
    let context = `Issue: ${issue.title}\n`;
    context += `Description: ${issue.description}\n`;
    context += `Status: ${issue.status}\n`;
    
    if (issue.severity) {
        context += `Severity: ${issue.severity}\n`;
    }
    
    if (issue.filePath) {
        context += `File: ${issue.filePath}`;
        if (issue.lineNumber) {
            context += `:${issue.lineNumber}`;
        }
        context += '\n';
    }
    
    if (gitContext) {
        context += `Git Branch: ${gitContext.branch}\n`;
        context += `Git Commit: ${gitContext.commit}\n`;
    }
    
    if (fileContext && fileContext.length > 0) {
        context += '\nRelevant Code:\n';
        fileContext.forEach(file => {
            context += `\n--- ${file.path} ---\n`;
            if (file.lineStart && file.lineEnd) {
                context += `Lines ${file.lineStart}-${file.lineEnd}:\n`;
            }
            context += file.content + '\n';
        });
    }
    
    return context;
}

export function formatPlanForDisplay(plan: ReproducePlan): string {
    let display = `Plan: ${plan.title}\n`;
    display += `Description: ${plan.description}\n`;
    display += `Environment: ${plan.environment.baseUrl}\n`;
    display += `Steps: ${plan.steps.length}\n`;
    display += `Expected Outcome: ${plan.expectedOutcome}\n`;
    
    if (plan.metadata.gitContext) {
        display += `Git Context: ${plan.metadata.gitContext.branch} (${plan.metadata.gitContext.commit})\n`;
    }
    
    display += '\nSteps:\n';
    plan.steps.forEach((step, index) => {
        display += `${index + 1}. ${step.type.toUpperCase()}: ${step.description}\n`;
        if (step.selector) {
            display += `   Selector: ${step.selector}\n`;
        }
        if (step.value) {
            display += `   Value: ${step.value}\n`;
        }
    });
    
    return display;
}

export function jsonReplacer(key: string, value: any): any {
    if (typeof value === 'bigint') {
        return value.toString();
    }
    if (value instanceof Date) {
        return value.toISOString();
    }
    return value;
}

export function serializePlanForWebview(plan: ReproducePlan): any {
    return {
        ...plan,
        metadata: {
            ...plan.metadata,
            generatedAt: plan.metadata.generatedAt.toISOString()
        }
    };
}

export function serializeIssueForWebview(issue: Issue): any {
    return {
        ...issue,
        id: issue.id.toString(),
        createdAt: issue.createdAt.toISOString(),
        updatedAt: issue.updatedAt.toISOString()
    };
}

export async function createArtifactsDirectory(issueId: string): Promise<string> {
    const workspaceRoot = getWorkspaceRoot();
    if (!workspaceRoot) {
        throw new Error('No workspace folder found');
    }
    
    const artifactsDir = path.join(workspaceRoot, '.debug-bot', 'artifacts', issueId);
    await fs.promises.mkdir(artifactsDir, { recursive: true });
    return artifactsDir;
}

export async function getArtifactPath(issueId: string, filename: string): Promise<string> {
    const artifactsDir = await createArtifactsDirectory(issueId);
    return path.join(artifactsDir, filename);
}

export function getArtifactIcon(type: Artifact['type']): string {
    switch (type) {
        case 'screenshot':
            return '📸';
        case 'video':
            return '🎥';
        case 'trace':
            return '📊';
        case 'log':
            return '📄';
        case 'code':
            return '💻';
        default:
            return '📎';
    }
}

export function formatFileSize(bytes: number): string {
    if (bytes === 0) return '0 Bytes';
    
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

export async function openTraceViewer(tracePath: string, config?: TraceViewerConfig): Promise<void> {
    try {
        const workspaceRoot = getWorkspaceRoot();
        if (!workspaceRoot) {
            throw new Error('No workspace folder found');
        }

        // Check if trace file exists
        if (!await fs.promises.access(tracePath).then(() => true).catch(() => false)) {
            throw new Error(`Trace file not found: ${tracePath}`);
        }

        // Use Playwright CLI to open trace viewer
        const command = 'npx';
        const args = ['playwright', 'show-trace', tracePath];
        
        if (config?.port) {
            args.push('--port', config.port.toString());
        }

        const child = spawn(command, args, {
            cwd: workspaceRoot,
            detached: true,
            stdio: 'ignore'
        });

        child.unref();

        if (config?.autoOpen !== false) {
            // Open browser to trace viewer (default port 9323)
            const port = config?.port || 9323;
            const url = `http://localhost:${port}`;
            
            // Small delay to let the server start
            setTimeout(() => {
                vscode.env.openExternal(vscode.Uri.parse(url));
            }, 2000);
        }

        await showInfoMessage(`Trace viewer opened at http://localhost:${config?.port || 9323}`);
    } catch (error) {
        const message = error instanceof Error ? error.message : 'Unknown error';
        await showErrorMessage(`Failed to open trace viewer: ${message}`);
    }
}

export async function downloadArtifact(artifactPath: string): Promise<void> {
    try {
        if (!await fs.promises.access(artifactPath).then(() => true).catch(() => false)) {
            throw new Error(`Artifact file not found: ${artifactPath}`);
        }

        const fileName = path.basename(artifactPath);
        const saveUri = await vscode.window.showSaveDialog({
            defaultUri: vscode.Uri.file(fileName),
            filters: getFileFilters(fileName)
        });

        if (saveUri) {
            await fs.promises.copyFile(artifactPath, saveUri.fsPath);
            await showInfoMessage(`Artifact saved to: ${saveUri.fsPath}`);
        }
    } catch (error) {
        const message = error instanceof Error ? error.message : 'Unknown error';
        await showErrorMessage(`Failed to download artifact: ${message}`);
    }
}

function getFileFilters(fileName: string): { [name: string]: string[] } {
    const ext = path.extname(fileName).toLowerCase();
    
    switch (ext) {
        case '.png':
        case '.jpg':
        case '.jpeg':
            return { 'Images': ['png', 'jpg', 'jpeg'] };
        case '.webm':
        case '.mp4':
            return { 'Videos': ['webm', 'mp4'] };
        case '.zip':
            return { 'Archives': ['zip'] };
        case '.log':
        case '.txt':
            return { 'Text Files': ['log', 'txt'] };
        default:
            return { 'All Files': ['*'] };
    }
}

export function validateArtifactFile(filePath: string): { valid: boolean; error?: string; type?: Artifact['type'] } {
    try {
        if (!fs.existsSync(filePath)) {
            return { valid: false, error: 'File does not exist' };
        }

        const stats = fs.statSync(filePath);
        if (!stats.isFile()) {
            return { valid: false, error: 'Path is not a file' };
        }

        if (stats.size === 0) {
            return { valid: false, error: 'File is empty' };
        }

        const ext = path.extname(filePath).toLowerCase();
        const fileName = path.basename(filePath).toLowerCase();
        
        let type: Artifact['type'] = 'log';
        
        if (ext === '.png' || ext === '.jpg' || ext === '.jpeg') {
            type = 'screenshot';
        } else if (ext === '.webm' || ext === '.mp4') {
            type = 'video';
        } else if (ext === '.zip' && fileName.includes('trace')) {
            type = 'trace';
        } else if (ext === '.js' || ext === '.ts' || ext === '.html' || ext === '.css') {
            type = 'code';
        }

        return { valid: true, type };
    } catch (error) {
        return { 
            valid: false, 
            error: error instanceof Error ? error.message : 'Unknown error' 
        };
    }
}

export function formatTestExecutionTime(durationMs: number): string {
    if (durationMs < 1000) {
        return `${durationMs}ms`;
    } else if (durationMs < 60000) {
        return `${(durationMs / 1000).toFixed(1)}s`;
    } else {
        const minutes = Math.floor(durationMs / 60000);
        const seconds = Math.floor((durationMs % 60000) / 1000);
        return `${minutes}m ${seconds}s`;
    }
}

export function getTestExecutionStatusIcon(status: string): string {
    switch (status) {
        case 'success':
            return '✅';
        case 'failure':
        case 'error':
            return '❌';
        case 'running':
            return '⏳';
        case 'pending':
            return '⏸️';
        default:
            return '❓';
    }
}

// Fix Hints Utility Functions
export function formatFixHintForDisplay(hint: FixHint): string {
    const prioritySymbol = getPrioritySymbol(hint.priority);
    const categorySymbol = getCategorySymbol(hint.category);
    const confidencePercent = Math.round(hint.confidence * 100);
    
    return `${prioritySymbol} ${hint.title} [${categorySymbol} ${hint.category}] (${confidencePercent}% confidence)\n\n${hint.description}\n\nRecommendation:\n${hint.recommendation}`;
}

function getPrioritySymbol(priority: FixHint['priority']): string {
    switch (priority) {
        case 'high':
            return '🔴';
        case 'medium':
            return '🟡';
        case 'low':
            return '🔵';
        default:
            return '⚪';
    }
}

function getCategorySymbol(category: FixHint['category']): string {
    const categoryIcons = {
        'assertion': '🧪',
        'timeout': '⏱️',
        'element': '🎯',
        'network': '🌐',
        'code': '💻',
        'environment': '⚙️'
    };
    return categoryIcons[category] || '📋';
}

// Filtering Utility Functions
export async function applyIssueFilter(issues: Issue[], filter: IssueFilter, dbPath: string): Promise<Issue[]> {
    let filtered = issues;

    // Filter by status
    if (filter.status && filter.status.length > 0) {
        filtered = filtered.filter(issue => filter.status!.includes(issue.status));
    }

    // Filter by severity
    if (filter.severity && filter.severity.length > 0) {
        filtered = filtered.filter(issue => issue.severity && filter.severity!.includes(issue.severity));
    }

    // Filter by tags
    if (filter.tags && filter.tags.length > 0) {
        filtered = filtered.filter(issue => {
            if (!issue.tags) return false;
            const issueTags = issue.tags.split(',').map(tag => tag.trim());
            return filter.tags!.some(filterTag => issueTags.includes(filterTag));
        });
    }

    // Filter by date range
    if (filter.dateRange) {
        filtered = filtered.filter(issue => {
            const issueDate = issue.createdAt;
            return issueDate >= filter.dateRange!.start && issueDate <= filter.dateRange!.end;
        });
    }

    // Filter by failed tests (requires database check)
    if (filter.hasFailedTests) {
        const filteredWithTests = [];
        for (const issue of filtered) {
            if (await hasFailedTests(issue.id, dbPath)) {
                filteredWithTests.push(issue);
            }
        }
        filtered = filteredWithTests;
    }

    // Filter by fix hints (requires database check)
    if (filter.hasFixHints) {
        const filteredWithHints = [];
        for (const issue of filtered) {
            if (await hasFixHints(issue.id, dbPath)) {
                filteredWithHints.push(issue);
            }
        }
        filtered = filteredWithHints;
    }

    return filtered;
}

export async function hasFailedTests(issueId: bigint, dbPath: string): Promise<boolean> {
    try {
        const db = new DB(dbPath);
        await db.initialize();
        const testRuns = await db.getTestRuns(issueId);
        await db.close();
        return testRuns.some(run => run.status === 'failure' || run.status === 'error');
    } catch (error) {
        console.error('Error checking failed tests:', error);
        return false;
    }
}

export async function hasFixHints(issueId: bigint, dbPath: string): Promise<boolean> {
    try {
        const db = new DB(dbPath);
        await db.initialize();
        const debugEvents = await db.getDebugEvents(issueId);
        await db.close();
        return debugEvents.some(event => event.eventType === 'hint_generated');
    } catch (error) {
        console.error('Error checking fix hints:', error);
        return false;
    }
}

// Status Badge Utility Functions
export function formatStatusBadge(statusBadge: StatusBadgeConfig): string {
    let badge = getStatusIcon(statusBadge.status);
    
    if (statusBadge.testStatus) {
        badge += ` ${getTestStatusIcon(statusBadge.testStatus)}`;
    }
    
    if (statusBadge.hasHints) {
        badge += ' 🔧';
    }
    
    if (statusBadge.severity) {
        badge += ` ${getSeverityIcon(statusBadge.severity)}`;
    }
    
    return badge;
}

function getStatusIcon(status: Issue['status']): string {
    switch (status) {
        case 'open':
            return '🔴';
        case 'in_progress':
            return '🟡';
        case 'resolved':
            return '🟢';
        case 'closed':
            return '⚫';
        default:
            return '❓';
    }
}

function getTestStatusIcon(testStatus: 'passed' | 'failed' | 'running' | 'pending'): string {
    switch (testStatus) {
        case 'passed':
            return '✅';
        case 'failed':
            return '❌';
        case 'running':
            return '⏳';
        case 'pending':
            return '⏸️';
        default:
            return '❓';
    }
}

function getSeverityIcon(severity: Issue['severity']): string {
    switch (severity) {
        case 'critical':
            return '🚨';
        case 'high':
            return '🔺';
        case 'medium':
            return '🔸';
        case 'low':
            return '🔹';
        default:
            return '';
    }
}

// Enhanced Timeline Utility Functions
export function createEnhancedTimelineEvent(debugEvent: DebugEvent): EnhancedTimelineEvent {
    const enhancedEvent: EnhancedTimelineEvent = {
        ...debugEvent,
        category: categorizeEvent(debugEvent.eventType),
        icon: getTimelineEventIcon(debugEvent.eventType),
        severity: getTimelineEventSeverity(debugEvent.eventType),
        expanded: false,
        relatedArtifacts: extractArtifacts(debugEvent.payload)
    };

    return enhancedEvent;
}

function categorizeEvent(eventType: DebugEvent['eventType']): EnhancedTimelineEvent['category'] {
    switch (eventType) {
        case 'run_started':
        case 'run_finished':
            return 'execution';
        case 'hint_generated':
        case 'plan_generated':
            return 'analysis';
        case 'error':
            return 'error';
        case 'plan_approved':
        case 'run_finished':
            return 'success';
        default:
            return 'info';
    }
}

function getTimelineEventIcon(eventType: DebugEvent['eventType']): string {
    const iconMap = {
        'issue_created': '📝',
        'plan_generated': '🎯',
        'plan_approved': '✅',
        'plan_rejected': '❌', 
        'run_started': '▶️',
        'run_finished': '🏁',
        'hint_generated': '🔧',
        'error': '🚨',
        'step': '👣',
        'assertion': '🧪',
        'info': 'ℹ️'
    };
    return iconMap[eventType] || '📋';
}

function getTimelineEventSeverity(eventType: DebugEvent['eventType']): EnhancedTimelineEvent['severity'] {
    switch (eventType) {
        case 'error':
            return 'critical';
        case 'plan_rejected':
            return 'high';
        case 'hint_generated':
        case 'plan_generated':
            return 'medium';
        default:
            return 'low';
    }
}

function extractArtifacts(payload?: string): string[] {
    if (!payload) return [];
    
    try {
        const data = JSON.parse(payload);
        
        // Look for artifact references in the payload
        const artifacts: string[] = [];
        
        if (data.tracePath) {
            artifacts.push(`Trace: ${data.tracePath}`);
        }
        
        if (data.screenshots && Array.isArray(data.screenshots)) {
            data.screenshots.forEach((screenshot: string) => {
                artifacts.push(`Screenshot: ${screenshot}`);
            });
        }
        
        if (data.artifacts && Array.isArray(data.artifacts)) {
            data.artifacts.forEach((artifact: any) => {
                artifacts.push(`${artifact.type}: ${artifact.path || artifact.filePath}`);
            });
        }
        
        return artifacts;
    } catch (error) {
        return [];
    }
}

// Alias functions for backward compatibility
const showInfoMessage = showInformationMessage;
export { showInfoMessage };

// Production Hardening Utility Functions
export function getProductionConfig(): ProductionConfig {
    const config = vscode.workspace.getConfiguration('debugHistory');
    
    const retryPolicy: RetryPolicy = {
        maxAttempts: config.get('retry.maxAttempts', 3),
        initialDelayMs: config.get('retry.initialDelayMs', 1000),
        maxDelayMs: config.get('retry.maxDelayMs', 30000),
        backoffMultiplier: config.get('retry.backoffMultiplier', 2),
        timeoutMs: config.get('retry.timeoutMs', 60000),
        retryableErrors: config.get('retry.retryableErrors', [
            'timeout', 'network', 'connection', 'ECONNREFUSED', 'ENOTFOUND', 
            'playwright', 'element not found', 'page crash'
        ]),
        flakyTestThreshold: config.get('retry.flakyTestThreshold', 0.3)
    };

    const secretMasking: SecretMaskingConfig = {
        enabled: config.get('secretMasking.enabled', true),
        patterns: config.get('secretMasking.patterns', []),
        customPatterns: config.get('secretMasking.customPatterns', []),
        preserveLength: config.get('secretMasking.preserveLength', false),
        maskingChar: config.get('secretMasking.maskingChar', '*')
    };

    return {
        retryPolicy,
        secretMasking,
        telemetry: {
            enabled: config.get('telemetry.enabled', false),
            endpoint: config.get('telemetry.endpoint'),
            batchSize: config.get('telemetry.batchSize', 10),
            flushIntervalMs: config.get('telemetry.flushIntervalMs', 30000),
            maxRetries: config.get('telemetry.maxRetries', 3)
        },
        errorReporting: {
            enabled: config.get('errorReporting.enabled', false),
            endpoint: config.get('errorReporting.endpoint'),
            includeStackTrace: config.get('errorReporting.includeStackTrace', true),
            maxReportsPerSession: config.get('errorReporting.maxReportsPerSession', 50)
        },
        performance: {
            enableMetrics: config.get('performance.enableMetrics', true),
            sampleRate: config.get('performance.sampleRate', 0.1),
            slowThresholdMs: config.get('performance.slowThresholdMs', 5000)
        }
    };
}

export function validateRetryPolicy(policy: RetryPolicy): { valid: boolean; errors: string[] } {
    const errors: string[] = [];

    if (policy.maxAttempts < 1 || policy.maxAttempts > 10) {
        errors.push('maxAttempts must be between 1 and 10');
    }

    if (policy.initialDelayMs < 0 || policy.initialDelayMs > 60000) {
        errors.push('initialDelayMs must be between 0 and 60000');
    }

    if (policy.maxDelayMs < policy.initialDelayMs) {
        errors.push('maxDelayMs must be greater than or equal to initialDelayMs');
    }

    if (policy.backoffMultiplier < 1 || policy.backoffMultiplier > 10) {
        errors.push('backoffMultiplier must be between 1 and 10');
    }

    if (policy.timeoutMs < 1000 || policy.timeoutMs > 300000) {
        errors.push('timeoutMs must be between 1000 and 300000');
    }

    if (policy.flakyTestThreshold < 0 || policy.flakyTestThreshold > 1) {
        errors.push('flakyTestThreshold must be between 0 and 1');
    }

    if (!Array.isArray(policy.retryableErrors)) {
        errors.push('retryableErrors must be an array');
    }

    return {
        valid: errors.length === 0,
        errors
    };
}

export function validateSecretMaskingConfig(config: SecretMaskingConfig): { valid: boolean; errors: string[] } {
    const errors: string[] = [];

    if (typeof config.enabled !== 'boolean') {
        errors.push('enabled must be a boolean');
    }

    if (!Array.isArray(config.patterns)) {
        errors.push('patterns must be an array');
    } else {
        config.patterns.forEach((pattern, index) => {
            if (!pattern.name || typeof pattern.name !== 'string') {
                errors.push(`patterns[${index}].name must be a non-empty string`);
            }
            if (!pattern.regex || typeof pattern.regex !== 'string') {
                errors.push(`patterns[${index}].regex must be a non-empty string`);
            } else {
                try {
                    new RegExp(pattern.regex, pattern.flags || 'g');
                } catch (error) {
                    errors.push(`patterns[${index}].regex is not a valid regular expression: ${error}`);
                }
            }
            if (!pattern.replacement || typeof pattern.replacement !== 'string') {
                errors.push(`patterns[${index}].replacement must be a non-empty string`);
            }
        });
    }

    if (!Array.isArray(config.customPatterns)) {
        errors.push('customPatterns must be an array');
    } else {
        config.customPatterns.forEach((pattern, index) => {
            if (typeof pattern !== 'string') {
                errors.push(`customPatterns[${index}] must be a string`);
            } else {
                try {
                    new RegExp(pattern, 'gi');
                } catch (error) {
                    errors.push(`customPatterns[${index}] is not a valid regular expression: ${error}`);
                }
            }
        });
    }

    if (typeof config.preserveLength !== 'boolean') {
        errors.push('preserveLength must be a boolean');
    }

    if (!config.maskingChar || typeof config.maskingChar !== 'string' || config.maskingChar.length !== 1) {
        errors.push('maskingChar must be a single character');
    }

    return {
        valid: errors.length === 0,
        errors
    };
}

export function validateProductionConfig(config: ProductionConfig): { valid: boolean; errors: string[] } {
    const errors: string[] = [];

    const retryValidation = validateRetryPolicy(config.retryPolicy);
    if (!retryValidation.valid) {
        errors.push(...retryValidation.errors.map(error => `retryPolicy.${error}`));
    }

    const secretMaskingValidation = validateSecretMaskingConfig(config.secretMasking);
    if (!secretMaskingValidation.valid) {
        errors.push(...secretMaskingValidation.errors.map(error => `secretMasking.${error}`));
    }

    // Validate telemetry config
    if (typeof config.telemetry.enabled !== 'boolean') {
        errors.push('telemetry.enabled must be a boolean');
    }

    if (config.telemetry.endpoint && !isValidUrl(config.telemetry.endpoint)) {
        errors.push('telemetry.endpoint must be a valid URL');
    }

    if (config.telemetry.batchSize < 1 || config.telemetry.batchSize > 100) {
        errors.push('telemetry.batchSize must be between 1 and 100');
    }

    if (config.telemetry.flushIntervalMs < 1000 || config.telemetry.flushIntervalMs > 300000) {
        errors.push('telemetry.flushIntervalMs must be between 1000 and 300000');
    }

    if (config.telemetry.maxRetries < 0 || config.telemetry.maxRetries > 10) {
        errors.push('telemetry.maxRetries must be between 0 and 10');
    }

    // Validate error reporting config
    if (typeof config.errorReporting.enabled !== 'boolean') {
        errors.push('errorReporting.enabled must be a boolean');
    }

    if (config.errorReporting.endpoint && !isValidUrl(config.errorReporting.endpoint)) {
        errors.push('errorReporting.endpoint must be a valid URL');
    }

    if (typeof config.errorReporting.includeStackTrace !== 'boolean') {
        errors.push('errorReporting.includeStackTrace must be a boolean');
    }

    if (config.errorReporting.maxReportsPerSession < 1 || config.errorReporting.maxReportsPerSession > 1000) {
        errors.push('errorReporting.maxReportsPerSession must be between 1 and 1000');
    }

    // Validate performance config
    if (typeof config.performance.enableMetrics !== 'boolean') {
        errors.push('performance.enableMetrics must be a boolean');
    }

    if (config.performance.sampleRate < 0 || config.performance.sampleRate > 1) {
        errors.push('performance.sampleRate must be between 0 and 1');
    }

    if (config.performance.slowThresholdMs < 100 || config.performance.slowThresholdMs > 60000) {
        errors.push('performance.slowThresholdMs must be between 100 and 60000');
    }

    return {
        valid: errors.length === 0,
        errors
    };
}

export function getDefaultRetryPolicy(): RetryPolicy {
    return {
        maxAttempts: 3,
        initialDelayMs: 1000,
        maxDelayMs: 30000,
        backoffMultiplier: 2,
        timeoutMs: 60000,
        retryableErrors: [
            'timeout', 'network', 'connection', 'ECONNREFUSED', 'ENOTFOUND',
            'playwright', 'element not found', 'page crash'
        ],
        flakyTestThreshold: 0.3
    };
}

export function getDefaultSecretMaskingConfig(): SecretMaskingConfig {
    return {
        enabled: true,
        patterns: [],
        customPatterns: [],
        preserveLength: false,
        maskingChar: '*'
    };
}

export function measurePerformance<T>(
    operation: () => Promise<T>,
    operationName: string
): Promise<{ result: T; duration: number; success: boolean; error?: Error }> {
    const startTime = Date.now();
    
    return operation()
        .then(result => ({
            result,
            duration: Date.now() - startTime,
            success: true
        }))
        .catch(error => ({
            result: undefined as any,
            duration: Date.now() - startTime,
            success: false,
            error: error as Error
        }));
}

export function createPerformanceReporter() {
    const metrics: Array<{
        operation: string;
        duration: number;
        timestamp: Date;
        success: boolean;
        error?: string;
    }> = [];

    return {
        record: (operation: string, duration: number, success: boolean, error?: Error) => {
            metrics.push({
                operation,
                duration,
                timestamp: new Date(),
                success,
                error: error?.message
            });
        },
        getMetrics: () => [...metrics],
        getAverageDuration: (operation?: string) => {
            const filteredMetrics = operation 
                ? metrics.filter(m => m.operation === operation)
                : metrics;
            
            if (filteredMetrics.length === 0) return 0;
            
            const totalDuration = filteredMetrics.reduce((sum, m) => sum + m.duration, 0);
            return totalDuration / filteredMetrics.length;
        },
        getSuccessRate: (operation?: string) => {
            const filteredMetrics = operation 
                ? metrics.filter(m => m.operation === operation)
                : metrics;
            
            if (filteredMetrics.length === 0) return 0;
            
            const successCount = filteredMetrics.filter(m => m.success).length;
            return successCount / filteredMetrics.length;
        },
        clear: () => {
            metrics.length = 0;
        }
    };
}

export function sanitizeForLogging(data: any): any {
    if (typeof data === 'string') {
        return data.replace(/[^\x20-\x7E]/g, '?');
    }
    
    if (Array.isArray(data)) {
        return data.map(item => sanitizeForLogging(item));
    }
    
    if (data && typeof data === 'object') {
        const sanitized: any = {};
        for (const [key, value] of Object.entries(data)) {
            sanitized[key] = sanitizeForLogging(value);
        }
        return sanitized;
    }
    
    return data;
}

export function createErrorReporter() {
    const errors: Array<{
        timestamp: Date;
        error: Error;
        context: Record<string, any>;
        severity: 'low' | 'medium' | 'high' | 'critical';
    }> = [];

    return {
        report: (error: Error, context: Record<string, any> = {}, severity: 'medium' as const) => {
            errors.push({
                timestamp: new Date(),
                error,
                context: sanitizeForLogging(context),
                severity
            });
        },
        getErrors: () => [...errors],
        getErrorsByType: (errorType: string) => {
            return errors.filter(e => e.error.name === errorType);
        },
        getErrorsBySeverity: (severity: 'low' | 'medium' | 'high' | 'critical') => {
            return errors.filter(e => e.severity === severity);
        },
        clear: () => {
            errors.length = 0;
        }
    };
}

export function parseConfigurationValue(value: string, type: 'string' | 'number' | 'boolean' | 'array'): any {
    switch (type) {
        case 'string':
            return value;
        case 'number':
            const num = parseFloat(value);
            if (isNaN(num)) {
                throw new Error(`Invalid number: ${value}`);
            }
            return num;
        case 'boolean':
            const lower = value.toLowerCase();
            if (lower === 'true') return true;
            if (lower === 'false') return false;
            throw new Error(`Invalid boolean: ${value}`);
        case 'array':
            try {
                return JSON.parse(value);
            } catch (error) {
                throw new Error(`Invalid array: ${value}`);
            }
        default:
            return value;
    }
}

export function formatConfigurationError(errors: string[]): string {
    if (errors.length === 0) {
        return 'Configuration is valid';
    }
    
    return `Configuration errors:\n${errors.map(error => `  - ${error}`).join('\n')}`;
}

export function generateSecureSessionId(): string {
    const timestamp = Date.now().toString(36);
    const randomPart = Math.random().toString(36).substring(2, 15);
    const extraRandom = Math.random().toString(36).substring(2, 10);
    return `session_${timestamp}_${randomPart}_${extraRandom}`;
}

export function isProductionEnvironment(): boolean {
    return process.env.NODE_ENV === 'production' || 
           process.env.VSCODE_ENV === 'production' ||
           vscode.env.appName.includes('VSCode');
}

export function createDebugLogger(enabled: boolean = false) {
    return {
        debug: (...args: any[]) => {
            if (enabled) {
                console.debug('[DEBUG]', ...args);
            }
        },
        info: (...args: any[]) => {
            console.info('[INFO]', ...args);
        },
        warn: (...args: any[]) => {
            console.warn('[WARN]', ...args);
        },
        error: (...args: any[]) => {
            console.error('[ERROR]', ...args);
        }
    };
}