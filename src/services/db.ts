import * as sqlite3 from 'sqlite3';
import * as path from 'path';
import { Issue, TestRun, Artifact, DebugEvent, DBOperations } from '../types';

export class DB implements DBOperations {
    private db: sqlite3.Database | null = null;
    private dbPath: string;

    constructor(dbPath: string) {
        this.dbPath = dbPath;
    }

    async initialize(): Promise<void> {
        return new Promise((resolve, reject) => {
            this.db = new sqlite3.Database(this.dbPath, (err) => {
                if (err) {
                    reject(err);
                    return;
                }
                this.createTables().then(resolve).catch(reject);
            });
        });
    }

    private async createTables(): Promise<void> {
        if (!this.db) {
            throw new Error('Database not initialized');
        }

        const createIssuesTable = `
            CREATE TABLE IF NOT EXISTS issues (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                description TEXT,
                status TEXT NOT NULL DEFAULT 'open',
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                file_path TEXT,
                line_number INTEGER,
                git_commit TEXT,
                git_branch TEXT,
                workspace_root TEXT,
                user_id TEXT,
                repo TEXT,
                branch TEXT,
                tags TEXT,
                severity TEXT
            )
        `;

        const createTestRunsTable = `
            CREATE TABLE IF NOT EXISTS test_runs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                issue_id INTEGER NOT NULL,
                status TEXT NOT NULL DEFAULT 'pending',
                started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                completed_at DATETIME,
                claude_session_id TEXT,
                playwright_trace TEXT,
                error_message TEXT,
                output TEXT,
                runner TEXT,
                plan TEXT,
                command TEXT,
                result TEXT,
                duration_ms INTEGER,
                stdout TEXT,
                stderr TEXT,
                FOREIGN KEY (issue_id) REFERENCES issues (id)
            )
        `;

        const createArtifactsTable = `
            CREATE TABLE IF NOT EXISTS artifacts (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                test_run_id INTEGER NOT NULL,
                type TEXT NOT NULL,
                file_path TEXT NOT NULL,
                description TEXT,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                kind TEXT,
                path TEXT,
                size_bytes INTEGER,
                meta TEXT,
                FOREIGN KEY (test_run_id) REFERENCES test_runs (id)
            )
        `;

        const createDebugEventsTable = `
            CREATE TABLE IF NOT EXISTS debug_events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                issue_id INTEGER NOT NULL,
                timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
                event_type TEXT NOT NULL,
                message TEXT NOT NULL,
                stack_trace TEXT,
                source_file TEXT,
                source_line INTEGER,
                source_column INTEGER,
                payload TEXT,
                FOREIGN KEY (issue_id) REFERENCES issues (id)
            )
        `;

        const migrateDebugEventsTable = `
            ALTER TABLE debug_events ADD COLUMN issue_id INTEGER;
            UPDATE debug_events SET issue_id = (
                SELECT issue_id FROM test_runs WHERE test_runs.id = debug_events.test_run_id
            ) WHERE issue_id IS NULL;
        `;

        return new Promise((resolve, reject) => {
            this.db!.serialize(() => {
                this.db!.run(createIssuesTable);
                this.db!.run(createTestRunsTable);
                this.db!.run(createArtifactsTable);
                this.db!.run(createDebugEventsTable, (err) => {
                    if (err) {
                        reject(err);
                    } else {
                        // Run migration for existing databases
                        this.migrateDebugEventsIfNeeded().then(() => {
                            resolve();
                        }).catch(reject);
                    }
                });
            });
        });
    }

    async insertIssue(issue: Omit<Issue, 'id'>): Promise<bigint> {
        if (!this.db) {
            throw new Error('Database not initialized');
        }

        const sql = `
            INSERT INTO issues (
                title, description, status, created_at, updated_at,
                file_path, line_number, git_commit, git_branch,
                workspace_root, user_id, repo, branch, tags, severity
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `;

        return new Promise((resolve, reject) => {
            this.db!.run(sql, [
                issue.title,
                issue.description,
                issue.status,
                issue.createdAt.toISOString(),
                issue.updatedAt.toISOString(),
                issue.filePath,
                issue.lineNumber,
                issue.gitCommit,
                issue.gitBranch,
                issue.workspaceRoot,
                issue.userId,
                issue.repo,
                issue.branch,
                issue.tags,
                issue.severity
            ], function(err) {
                if (err) {
                    reject(err);
                } else {
                    resolve(BigInt(this.lastID));
                }
            });
        });
    }

    async getIssues(): Promise<Issue[]> {
        if (!this.db) {
            throw new Error('Database not initialized');
        }

        const sql = `SELECT * FROM issues ORDER BY created_at DESC`;

        return new Promise((resolve, reject) => {
            this.db!.all(sql, [], (err, rows: any[]) => {
                if (err) {
                    reject(err);
                } else {
                    const issues = rows.map(row => this.rowToIssue(row));
                    resolve(issues);
                }
            });
        });
    }

    async getIssueById(id: bigint): Promise<Issue | null> {
        if (!this.db) {
            throw new Error('Database not initialized');
        }

        const sql = `SELECT * FROM issues WHERE id = ?`;

        return new Promise((resolve, reject) => {
            this.db!.get(sql, [id.toString()], (err, row: any) => {
                if (err) {
                    reject(err);
                } else if (row) {
                    resolve(this.rowToIssue(row));
                } else {
                    resolve(null);
                }
            });
        });
    }

    async updateIssue(id: bigint, updates: Partial<Issue>): Promise<boolean> {
        if (!this.db) {
            throw new Error('Database not initialized');
        }

        const fields = Object.keys(updates).filter(key => key !== 'id');
        if (fields.length === 0) {
            return true;
        }

        const setClause = fields.map(field => `${this.camelToSnake(field)} = ?`).join(', ');
        const sql = `UPDATE issues SET ${setClause}, updated_at = ? WHERE id = ?`;

        const values = fields.map(field => {
            const value = updates[field as keyof Issue];
            if (value instanceof Date) {
                return value.toISOString();
            }
            return value;
        });
        values.push(new Date().toISOString());
        values.push(id.toString());

        return new Promise((resolve, reject) => {
            this.db!.run(sql, values, function(err) {
                if (err) {
                    reject(err);
                } else {
                    resolve(this.changes > 0);
                }
            });
        });
    }

    async deleteIssue(id: bigint): Promise<boolean> {
        if (!this.db) {
            throw new Error('Database not initialized');
        }

        const sql = `DELETE FROM issues WHERE id = ?`;

        return new Promise((resolve, reject) => {
            this.db!.run(sql, [id.toString()], function(err) {
                if (err) {
                    reject(err);
                } else {
                    resolve(this.changes > 0);
                }
            });
        });
    }

    async insertTestRun(testRun: Omit<TestRun, 'id'>): Promise<bigint> {
        if (!this.db) {
            throw new Error('Database not initialized');
        }

        const sql = `
            INSERT INTO test_runs (
                issue_id, status, started_at, completed_at, claude_session_id,
                playwright_trace, error_message, output, runner, plan,
                command, result, duration_ms, stdout, stderr
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `;

        return new Promise((resolve, reject) => {
            this.db!.run(sql, [
                testRun.issueId.toString(),
                testRun.status,
                testRun.startedAt.toISOString(),
                testRun.completedAt?.toISOString(),
                testRun.claudeSessionId,
                testRun.playwrightTrace,
                testRun.errorMessage,
                testRun.output,
                testRun.runner,
                testRun.plan,
                testRun.command,
                testRun.result,
                testRun.duration_ms,
                testRun.stdout,
                testRun.stderr
            ], function(err) {
                if (err) {
                    reject(err);
                } else {
                    resolve(BigInt(this.lastID));
                }
            });
        });
    }

    async getTestRuns(issueId: bigint): Promise<TestRun[]> {
        if (!this.db) {
            throw new Error('Database not initialized');
        }

        const sql = `SELECT * FROM test_runs WHERE issue_id = ? ORDER BY started_at DESC`;

        return new Promise((resolve, reject) => {
            this.db!.all(sql, [issueId.toString()], (err, rows: any[]) => {
                if (err) {
                    reject(err);
                } else {
                    const testRuns = rows.map(row => this.rowToTestRun(row));
                    resolve(testRuns);
                }
            });
        });
    }

    async updateTestRun(id: bigint, updates: Partial<Omit<TestRun, 'id'>>): Promise<boolean> {
        if (!this.db) {
            throw new Error('Database not initialized');
        }

        const fields = Object.keys(updates).filter(key => key !== 'id');
        if (fields.length === 0) {
            return true;
        }

        const setClause = fields.map(field => `${this.camelToSnake(field)} = ?`).join(', ');
        const sql = `UPDATE test_runs SET ${setClause} WHERE id = ?`;

        const values = fields.map(field => {
            const value = updates[field as keyof Omit<TestRun, 'id'>];
            if (value instanceof Date) {
                return value.toISOString();
            }
            if (typeof value === 'bigint') {
                return value.toString();
            }
            return value;
        });
        values.push(id.toString());

        return new Promise((resolve, reject) => {
            this.db!.run(sql, values, function(err) {
                if (err) {
                    reject(err);
                } else {
                    resolve(this.changes > 0);
                }
            });
        });
    }

    async insertArtifact(artifact: Omit<Artifact, 'id'>): Promise<bigint> {
        if (!this.db) {
            throw new Error('Database not initialized');
        }

        const sql = `
            INSERT INTO artifacts (
                test_run_id, type, file_path, description, created_at,
                kind, path, size_bytes, meta
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `;

        return new Promise((resolve, reject) => {
            this.db!.run(sql, [
                artifact.testRunId.toString(),
                artifact.type,
                artifact.filePath,
                artifact.description,
                artifact.createdAt.toISOString(),
                artifact.kind,
                artifact.path,
                artifact.size_bytes,
                artifact.meta
            ], function(err) {
                if (err) {
                    reject(err);
                } else {
                    resolve(BigInt(this.lastID));
                }
            });
        });
    }

    async getArtifacts(testRunId: bigint): Promise<Artifact[]> {
        if (!this.db) {
            throw new Error('Database not initialized');
        }

        const sql = `SELECT * FROM artifacts WHERE test_run_id = ? ORDER BY created_at DESC`;

        return new Promise((resolve, reject) => {
            this.db!.all(sql, [testRunId.toString()], (err, rows: any[]) => {
                if (err) {
                    reject(err);
                } else {
                    const artifacts = rows.map(row => this.rowToArtifact(row));
                    resolve(artifacts);
                }
            });
        });
    }

    async insertDebugEvent(event: Omit<DebugEvent, 'id'>): Promise<bigint> {
        if (!this.db) {
            throw new Error('Database not initialized');
        }

        const sql = `
            INSERT INTO debug_events (
                issue_id, timestamp, event_type, message, stack_trace,
                source_file, source_line, source_column, payload
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `;

        return new Promise((resolve, reject) => {
            this.db!.run(sql, [
                event.issueId.toString(),
                event.timestamp.toISOString(),
                event.event_type || event.eventType,
                event.message,
                event.stackTrace,
                event.sourceLocation?.file,
                event.sourceLocation?.line,
                event.sourceLocation?.column,
                event.payload
            ], function(err) {
                if (err) {
                    reject(err);
                } else {
                    resolve(BigInt(this.lastID));
                }
            });
        });
    }

    async insertDebugEventForIssue(issueId: bigint, eventType: DebugEvent['eventType'], message: string, payload?: string): Promise<bigint> {
        const event: Omit<DebugEvent, 'id'> = {
            issueId,
            timestamp: new Date(),
            eventType,
            message,
            payload
        };
        return this.insertDebugEvent(event);
    }

    async getDebugEvents(issueId: bigint): Promise<DebugEvent[]> {
        if (!this.db) {
            throw new Error('Database not initialized');
        }

        const sql = `SELECT * FROM debug_events WHERE issue_id = ? ORDER BY timestamp ASC`;

        return new Promise((resolve, reject) => {
            this.db!.all(sql, [issueId.toString()], (err, rows: any[]) => {
                if (err) {
                    reject(err);
                } else {
                    const events = rows.map(row => this.rowToDebugEvent(row));
                    resolve(events);
                }
            });
        });
    }

    async close(): Promise<void> {
        if (!this.db) {
            return;
        }

        return new Promise((resolve, reject) => {
            this.db!.close((err) => {
                if (err) {
                    reject(err);
                } else {
                    this.db = null;
                    resolve();
                }
            });
        });
    }

    private rowToIssue(row: any): Issue {
        return {
            id: BigInt(row.id),
            title: row.title,
            description: row.description,
            status: row.status,
            createdAt: new Date(row.created_at),
            updatedAt: new Date(row.updated_at),
            filePath: row.file_path,
            lineNumber: row.line_number,
            gitCommit: row.git_commit,
            gitBranch: row.git_branch,
            workspaceRoot: row.workspace_root,
            userId: row.user_id,
            repo: row.repo,
            branch: row.branch,
            tags: row.tags,
            severity: row.severity
        };
    }

    private rowToTestRun(row: any): TestRun {
        return {
            id: BigInt(row.id),
            issueId: BigInt(row.issue_id),
            status: row.status,
            startedAt: new Date(row.started_at),
            completedAt: row.completed_at ? new Date(row.completed_at) : undefined,
            claudeSessionId: row.claude_session_id,
            playwrightTrace: row.playwright_trace,
            errorMessage: row.error_message,
            output: row.output,
            runner: row.runner,
            plan: row.plan,
            command: row.command,
            result: row.result,
            duration_ms: row.duration_ms,
            stdout: row.stdout,
            stderr: row.stderr
        };
    }

    private rowToArtifact(row: any): Artifact {
        return {
            id: BigInt(row.id),
            testRunId: BigInt(row.test_run_id),
            type: row.type,
            filePath: row.file_path,
            description: row.description,
            createdAt: new Date(row.created_at),
            kind: row.kind,
            path: row.path,
            size_bytes: row.size_bytes,
            meta: row.meta
        };
    }

    private rowToDebugEvent(row: any): DebugEvent {
        return {
            id: BigInt(row.id),
            issueId: BigInt(row.issue_id),
            timestamp: new Date(row.timestamp),
            eventType: row.event_type,
            message: row.message,
            stackTrace: row.stack_trace,
            sourceLocation: row.source_file ? {
                file: row.source_file,
                line: row.source_line,
                column: row.source_column
            } : undefined,
            event_type: row.event_type,
            payload: row.payload
        };
    }

    private async migrateDebugEventsIfNeeded(): Promise<void> {
        if (!this.db) {
            throw new Error('Database not initialized');
        }

        return new Promise((resolve, reject) => {
            // Check table structure
            this.db!.all("PRAGMA table_info(debug_events)", [], (err, columns: any[]) => {
                if (err) {
                    reject(err);
                    return;
                }

                const hasIssueId = columns.some(col => col.name === 'issue_id');
                const hasTestRunId = columns.some(col => col.name === 'test_run_id');
                
                if (!hasIssueId) {
                    // Need to migrate - add issue_id column and populate it if test_run_id exists
                    this.db!.serialize(() => {
                        this.db!.run("ALTER TABLE debug_events ADD COLUMN issue_id INTEGER");
                        
                        if (hasTestRunId) {
                            // Only try to backfill if test_run_id column exists
                            this.db!.run(`
                                UPDATE debug_events SET issue_id = (
                                    SELECT issue_id FROM test_runs WHERE test_runs.id = debug_events.test_run_id
                                ) WHERE issue_id IS NULL AND test_run_id IS NOT NULL
                            `, (err) => {
                                if (err) {
                                    console.warn('Failed to backfill issue_id from test_run_id:', err.message);
                                }
                                resolve(); // Continue even if backfill fails
                            });
                        } else {
                            console.warn('test_run_id column missing, skipping backfill of issue_id');
                            resolve();
                        }
                    });
                } else {
                    resolve();
                }
            });
        });
    }

    private camelToSnake(str: string): string {
        return str.replace(/[A-Z]/g, letter => `_${letter.toLowerCase()}`);
    }
}