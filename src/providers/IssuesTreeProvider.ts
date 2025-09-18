import * as vscode from 'vscode';
import { Issue, IssueTreeItem, IssueFilter, FilterOptions, StatusBadgeConfig, TestRun, DebugEvent } from '../types';
import { formatDate, getDBPath, applyIssueFilter, formatStatusBadge, hasFailedTests, hasFixHints } from '../util';
import { DB } from '../services/db';

export class IssuesTreeProvider implements vscode.TreeDataProvider<IssueTreeItem> {
    private _onDidChangeTreeData: vscode.EventEmitter<IssueTreeItem | undefined | null | void> = new vscode.EventEmitter<IssueTreeItem | undefined | null | void>();
    readonly onDidChangeTreeData: vscode.Event<IssueTreeItem | undefined | null | void> = this._onDidChangeTreeData.event;

    private issues: Issue[] = [];
    private filteredIssues: Issue[] = [];
    private dbPath: string;
    private filterOptions: FilterOptions = {
        activeFilters: {},
        quickFilters: {
            showOnlyFailed: false,
            showOnlyWithHints: false,
            showRecentOnly: false
        }
    };

    constructor() {
        this.dbPath = getDBPath();
        this.loadIssuesFromDatabase().catch(error => {
            console.error('Failed to load issues from database:', error);
        });
    }

    async loadIssuesFromDatabase(): Promise<void> {
        try {
            const db = new DB(this.dbPath);
            await db.initialize();
            this.issues = await db.getIssues();
            await db.close();
            await this.applyFilters();
            this.refresh();
        } catch (error) {
            console.error('Error loading issues from database:', error);
            this.issues = [];
            this.filteredIssues = [];
        }
    }

    refresh(): void {
        this._onDidChangeTreeData.fire();
    }

    async getTreeItem(element: IssueTreeItem): Promise<vscode.TreeItem> {
        const item = new vscode.TreeItem(element.title, vscode.TreeItemCollapsibleState.None);
        
        // Get enhanced status badge information
        const issue = this._findIssueById(element.id);
        const statusBadge = await this.getStatusBadge(issue);
        
        item.description = formatStatusBadge(statusBadge);
        item.tooltip = await this.buildTooltip(issue);
        item.contextValue = 'issue';
        
        // Add icons based on status and test results
        item.iconPath = this.getIssueIcon(statusBadge);
        
        item.command = {
            command: 'debugHistory.openIssuePanel',
            title: 'Open Issue Panel',
            arguments: [issue]
        };

        return item;
    }

    getChildren(element?: IssueTreeItem): Thenable<IssueTreeItem[]> {
        if (!element) {
            // Root level - return all issues grouped by status
            return Promise.resolve(this._getIssueItems());
        }
        return Promise.resolve([]);
    }

    private _getIssueItems(): IssueTreeItem[] {
        return this.filteredIssues.map(issue => ({
            id: issue.id,
            title: issue.title,
            status: issue.status,
            description: issue.description,
            createdAt: issue.createdAt
        }));
    }

    private _getStatusIcon(status: Issue['status']): string {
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

    private _findIssueById(id: bigint): Issue | undefined {
        return this.issues.find(issue => issue.id === id);
    }

    async addIssue(issue: Issue): Promise<void> {
        this.issues.unshift(issue); // Add to beginning of list
        await this.applyFilters();
        this.refresh();
    }

    async updateIssue(issueId: bigint, updates: Partial<Issue>): Promise<void> {
        try {
            const db = new DB(this.dbPath);
            await db.initialize();
            const success = await db.updateIssue(issueId, updates);
            await db.close();
            
            if (success) {
                const issueIndex = this.issues.findIndex(issue => issue.id === issueId);
                if (issueIndex !== -1) {
                    this.issues[issueIndex] = { ...this.issues[issueIndex], ...updates, updatedAt: new Date() };
                    await this.applyFilters();
                    this.refresh();
                }
            }
        } catch (error) {
            console.error('Error updating issue in database:', error);
        }
    }

    async removeIssue(issueId: bigint): Promise<void> {
        try {
            const db = new DB(this.dbPath);
            await db.initialize();
            const success = await db.deleteIssue(issueId);
            await db.close();
            
            if (success) {
                this.issues = this.issues.filter(issue => issue.id !== issueId);
                await this.applyFilters();
                this.refresh();
            }
        } catch (error) {
            console.error('Error removing issue from database:', error);
        }
    }

    getIssues(): Issue[] {
        return [...this.issues];
    }

    getIssueById(id: bigint): Issue | undefined {
        return this._findIssueById(id);
    }

    // Filter Management Methods
    async setFilter(filter: IssueFilter): Promise<void> {
        this.filterOptions.activeFilters = filter;
        await this.applyFilters();
        this.refresh();
    }

    async setQuickFilter(filterType: keyof FilterOptions['quickFilters'], value: boolean): Promise<void> {
        this.filterOptions.quickFilters[filterType] = value;
        await this.applyFilters();
        this.refresh();
    }

    clearFilters(): void {
        this.filterOptions = {
            activeFilters: {},
            quickFilters: {
                showOnlyFailed: false,
                showOnlyWithHints: false,
                showRecentOnly: false
            }
        };
        this.filteredIssues = [...this.issues];
        this.refresh();
    }

    getFilterOptions(): FilterOptions {
        return { ...this.filterOptions };
    }

    private async applyFilters(): Promise<void> {
        try {
            // First apply utility-based filters
            let filtered = await applyIssueFilter(this.issues, this.filterOptions.activeFilters, this.dbPath);
            
            // Apply quick filters
            if (this.filterOptions.quickFilters.showOnlyFailed) {
                const filteredWithTests = [];
                for (const issue of filtered) {
                    if (await hasFailedTests(issue.id, this.dbPath)) {
                        filteredWithTests.push(issue);
                    }
                }
                filtered = filteredWithTests;
            }

            if (this.filterOptions.quickFilters.showOnlyWithHints) {
                const filteredWithHints = [];
                for (const issue of filtered) {
                    if (await hasFixHints(issue.id, this.dbPath)) {
                        filteredWithHints.push(issue);
                    }
                }
                filtered = filteredWithHints;
            }

            if (this.filterOptions.quickFilters.showRecentOnly) {
                const oneWeekAgo = new Date();
                oneWeekAgo.setDate(oneWeekAgo.getDate() - 7);
                filtered = filtered.filter(issue => issue.createdAt >= oneWeekAgo);
            }

            this.filteredIssues = filtered;
        } catch (error) {
            console.error('Error applying filters:', error);
            this.filteredIssues = [...this.issues];
        }
    }

    private async getStatusBadge(issue: Issue | undefined): Promise<StatusBadgeConfig> {
        if (!issue) {
            return {
                status: 'open',
                hasHints: false
            };
        }

        const testStatus = await this.getTestStatus(issue.id);
        const hintsExist = await hasFixHints(issue.id, this.dbPath);

        return {
            status: issue.status,
            testStatus,
            hasHints: hintsExist,
            severity: issue.severity
        };
    }

    private async getTestStatus(issueId: bigint): Promise<'passed' | 'failed' | 'running' | 'pending' | undefined> {
        try {
            const db = new DB(this.dbPath);
            await db.initialize();
            const testRuns = await db.getTestRuns(issueId);
            await db.close();

            if (testRuns.length === 0) {
                return 'pending';
            }

            // Get the most recent test run
            const latestRun = testRuns.sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())[0];

            switch (latestRun.status) {
                case 'running':
                    return 'running';
                case 'success':
                    return 'passed';
                case 'failure':
                case 'error':
                    return 'failed';
                default:
                    return 'pending';
            }
        } catch (error) {
            console.error('Error getting test status for issue:', issueId, error);
            return undefined;
        }
    }

    private async buildTooltip(issue: Issue | undefined): Promise<string> {
        if (!issue) {
            return 'Issue not found';
        }

        const statusBadge = await this.getStatusBadge(issue);
        const testStatusText = statusBadge.testStatus ? ` | Tests: ${statusBadge.testStatus}` : '';
        const hintsText = statusBadge.hasHints ? ' | Has fix hints' : '';
        const severityText = issue.severity ? ` | Severity: ${issue.severity}` : '';
        const tagsText = issue.tags ? ` | Tags: ${issue.tags}` : '';

        return `${issue.title}

Status: ${issue.status}${testStatusText}${hintsText}${severityText}${tagsText}
Created: ${formatDate(issue.createdAt)}
Updated: ${formatDate(issue.updatedAt)}

${issue.description}`;
    }

    private getIssueIcon(statusBadge: StatusBadgeConfig): vscode.ThemeIcon {
        // Determine icon based on status and test results
        if (statusBadge.testStatus === 'failed') {
            return new vscode.ThemeIcon('error', new vscode.ThemeColor('errorForeground'));
        }
        
        if (statusBadge.testStatus === 'passed') {
            return new vscode.ThemeIcon('check', new vscode.ThemeColor('gitDecoration.addedResourceForeground'));
        }

        if (statusBadge.testStatus === 'running') {
            return new vscode.ThemeIcon('sync~spin', new vscode.ThemeColor('debugIcon.startForeground'));
        }

        // Default icons based on issue status
        switch (statusBadge.status) {
            case 'open':
                return new vscode.ThemeIcon('issues', new vscode.ThemeColor('errorForeground'));
            case 'in_progress':
                return new vscode.ThemeIcon('loading~spin', new vscode.ThemeColor('debugIcon.startForeground'));
            case 'resolved':
                return new vscode.ThemeIcon('check-all', new vscode.ThemeColor('gitDecoration.addedResourceForeground'));
            case 'closed':
                return new vscode.ThemeIcon('circle-slash', new vscode.ThemeColor('disabledForeground'));
            default:
                return new vscode.ThemeIcon('question');
        }
    }

    // Command methods for VS Code commands
    async showFilterDialog(): Promise<void> {
        // This would show a quick pick or input dialog for filtering
        const options = [
            'Show only failed tests',
            'Show only issues with fix hints',
            'Show recent issues (last 7 days)',
            'Filter by status...',
            'Filter by severity...',
            'Filter by tags...',
            'Clear all filters'
        ];

        const selected = await vscode.window.showQuickPick(options, {
            placeHolder: 'Select filter option'
        });

        if (!selected) return;

        switch (selected) {
            case 'Show only failed tests':
                await this.setQuickFilter('showOnlyFailed', !this.filterOptions.quickFilters.showOnlyFailed);
                break;
            case 'Show only issues with fix hints':
                await this.setQuickFilter('showOnlyWithHints', !this.filterOptions.quickFilters.showOnlyWithHints);
                break;
            case 'Show recent issues (last 7 days)':
                await this.setQuickFilter('showRecentOnly', !this.filterOptions.quickFilters.showRecentOnly);
                break;
            case 'Filter by status...':
                await this.showStatusFilter();
                break;
            case 'Filter by severity...':
                await this.showSeverityFilter();
                break;
            case 'Filter by tags...':
                await this.showTagsFilter();
                break;
            case 'Clear all filters':
                this.clearFilters();
                vscode.window.showInformationMessage('All filters cleared');
                break;
        }
    }

    private async showStatusFilter(): Promise<void> {
        const statuses: Issue['status'][] = ['open', 'in_progress', 'resolved', 'closed'];
        const selected = await vscode.window.showQuickPick(statuses.map(status => ({
            label: status,
            picked: this.filterOptions.activeFilters.status?.includes(status) ?? false
        })), {
            canPickMany: true,
            placeHolder: 'Select status filters'
        });

        if (selected) {
            await this.setFilter({
                ...this.filterOptions.activeFilters,
                status: selected.map(item => item.label as Issue['status'])
            });
        }
    }

    private async showSeverityFilter(): Promise<void> {
        const severities: Issue['severity'][] = ['low', 'medium', 'high', 'critical'];
        const selected = await vscode.window.showQuickPick(severities.map(severity => ({
            label: severity || 'undefined',
            picked: this.filterOptions.activeFilters.severity?.includes(severity) ?? false
        })), {
            canPickMany: true,
            placeHolder: 'Select severity filters'
        });

        if (selected) {
            await this.setFilter({
                ...this.filterOptions.activeFilters,
                severity: selected.map(item => item.label as Issue['severity']).filter(s => s !== 'undefined')
            });
        }
    }

    private async showTagsFilter(): Promise<void> {
        const input = await vscode.window.showInputBox({
            prompt: 'Enter tags to filter by (comma-separated)',
            value: this.filterOptions.activeFilters.tags?.join(', ') || ''
        });

        if (input !== undefined) {
            const tags = input.split(',').map(tag => tag.trim()).filter(tag => tag.length > 0);
            await this.setFilter({
                ...this.filterOptions.activeFilters,
                tags: tags.length > 0 ? tags : undefined
            });
        }
    }
}