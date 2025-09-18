export interface Issue {
  id: bigint;
  title: string;
  description: string;
  status: 'open' | 'in_progress' | 'resolved' | 'closed';
  createdAt: Date;
  updatedAt: Date;
  filePath?: string;
  lineNumber?: number;
  gitCommit?: string;
  gitBranch?: string;
  workspaceRoot?: string;
  userId?: string;
  repo?: string;
  branch?: string;
  tags?: string;
  severity?: 'low' | 'medium' | 'high' | 'critical';
}

export interface TestRun {
  id: bigint;
  issueId: bigint;
  status: 'pending' | 'running' | 'success' | 'failure' | 'error';
  startedAt: Date;
  completedAt?: Date;
  claudeSessionId?: string;
  playwrightTrace?: string;
  errorMessage?: string;
  output?: string;
  runner?: string;
  plan?: string;
  command?: string;
  result?: string;
  duration_ms?: number;
  stdout?: string;
  stderr?: string;
}

export interface Artifact {
  id: bigint;
  testRunId: bigint;
  type: 'screenshot' | 'video' | 'trace' | 'log' | 'code';
  filePath: string;
  description?: string;
  createdAt: Date;
  kind?: string;
  path?: string;
  size_bytes?: number;
  meta?: string;
}

export interface DebugEvent {
  id: bigint;
  issueId: bigint;
  timestamp: Date;
  eventType: 'issue_created' | 'plan_generated' | 'plan_approved' | 'plan_rejected' | 'run_started' | 'run_finished' | 'hint_generated' | 'step' | 'assertion' | 'error' | 'info';
  message: string;
  stackTrace?: string;
  sourceLocation?: {
    file: string;
    line: number;
    column: number;
  };
  event_type?: string;
  payload?: string;
}

export interface MCPEndpoint {
  type: 'mysql' | 'playwright';
  url: string;
  credentials?: {
    username?: string;
    password?: string;
    token?: string;
  };
}

export interface MCPConfig {
  endpoints: {
    mysql: string;
    playwright: string;
  };
  baseUrl: string;
  claudeApiKey: string;
}

export interface WorkspaceContext {
  filePath?: string;
  lineNumber?: number;
  selectedText?: string;
  gitCommit?: string;
  gitBranch?: string;
  workspaceRoot?: string;
}

export interface IssueTreeItem {
  id: bigint;
  title: string;
  status: Issue['status'];
  description: string;
  createdAt: Date;
}

export interface MessageFromWebview {
  command: string;
  data?: any;
}

export interface MessageToWebview {
  command: string;
  data?: any;
}

export interface DBOperations {
  insertIssue(issue: Omit<Issue, 'id'>): Promise<bigint>;
  getIssues(): Promise<Issue[]>;
  getIssueById(id: bigint): Promise<Issue | null>;
  updateIssue(id: bigint, updates: Partial<Issue>): Promise<boolean>;
  deleteIssue(id: bigint): Promise<boolean>;
  insertTestRun(testRun: Omit<TestRun, 'id'>): Promise<bigint>;
  getTestRuns(issueId: bigint): Promise<TestRun[]>;
  insertArtifact(artifact: Omit<Artifact, 'id'>): Promise<bigint>;
  getArtifacts(testRunId: bigint): Promise<Artifact[]>;
  insertDebugEvent(event: Omit<DebugEvent, 'id'>): Promise<bigint>;
  getDebugEvents(issueId: bigint): Promise<DebugEvent[]>;
  insertDebugEventForIssue(issueId: bigint, eventType: DebugEvent['eventType'], message: string, payload?: string): Promise<bigint>;
}

export interface MCPToolCall {
  method: string;
  params: any;
}

export interface MCPResponse {
  result?: any;
  error?: string;
}

export interface PlanStep {
  type: 'navigate' | 'click' | 'type' | 'wait' | 'assertion' | 'custom';
  selector?: string;
  value?: string;
  timeout?: number;
  description: string;
  expected?: string;
}

export interface PlanEnvironment {
  baseUrl: string;
  viewport: {
    width: number;
    height: number;
  };
  browser?: string;
  headless?: boolean;
  slowMo?: number;
}

export interface ReproducePlan {
  id: string;
  title: string;
  description: string;
  environment: PlanEnvironment;
  steps: PlanStep[];
  expectedOutcome: string;
  metadata: {
    generatedAt: Date;
    issueId: string;
    gitContext?: {
      commit: string;
      branch: string;
      files: string[];
    };
  };
}

export interface ClaudePromptContext {
  issue: Issue;
  gitContext: {
    currentCommit: string;
    currentBranch: string;
    workspaceRoot: string;
    relevantFiles: Array<{
      path: string;
      content: string;
      lineStart?: number;
      lineEnd?: number;
    }>;
  };
  workspaceContext: WorkspaceContext;
}

export interface PlanGenerationResult {
  success: boolean;
  plan?: ReproducePlan;
  error?: string;
  claudeResponse?: string;
}

export interface ClaudeApiConfig {
  apiKey: string;
  model: string;
  maxTokens: number;
  temperature: number;
}

export interface PlaywrightExecutionResult {
  success: boolean;
  duration: number;
  error?: string;
  steps: Array<{
    step: PlanStep;
    result: 'success' | 'failure' | 'skipped';
    duration: number;
    error?: string;
    screenshot?: string;
  }>;
  artifacts: {
    trace?: string;
    video?: string;
    screenshots: string[];
    logs: string[];
  };
  testOutput: {
    stdout: string;
    stderr: string;
  };
}

export interface ArtifactCollectionResult {
  success: boolean;
  artifacts: Array<{
    type: Artifact['type'];
    filePath: string;
    size: number;
    description?: string;
  }>;
  errors: string[];
}

export interface TestExecutionProgress {
  status: 'initializing' | 'executing' | 'collecting_artifacts' | 'completed' | 'failed';
  currentStep?: number;
  totalSteps?: number;
  message: string;
  artifacts?: string[];
}

export interface TraceViewerConfig {
  tracePath: string;
  port?: number;
  autoOpen?: boolean;
}

export interface FixHint {
  id: string;
  title: string;
  description: string;
  actionText: string;
  priority: 'high' | 'medium' | 'low';
  category: 'assertion' | 'timeout' | 'element' | 'network' | 'code' | 'environment';
  confidence: number;
  recommendation: string;
}

export interface FixHintsGenerationResult {
  success: boolean;
  hints: FixHint[];
  error?: string;
  analysisDetails?: {
    errorType: string;
    rootCause: string;
    context: string;
  };
}

export interface IssueFilter {
  status?: Issue['status'][];
  tags?: string[];
  severity?: Issue['severity'][];
  hasFailedTests?: boolean;
  hasFixHints?: boolean;
  dateRange?: {
    start: Date;
    end: Date;
  };
}

export interface FilterOptions {
  activeFilters: IssueFilter;
  quickFilters: {
    showOnlyFailed: boolean;
    showOnlyWithHints: boolean;
    showRecentOnly: boolean;
  };
}

export interface EnhancedTimelineEvent extends DebugEvent {
  category: 'execution' | 'analysis' | 'error' | 'success' | 'info';
  icon: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  expanded?: boolean;
  relatedArtifacts?: string[];
}

export interface StatusBadgeConfig {
  status: Issue['status'];
  testStatus?: 'passed' | 'failed' | 'running' | 'pending';
  hasHints: boolean;
  severity?: Issue['severity'];
}

export interface RetryPolicy {
  maxAttempts: number;
  initialDelayMs: number;
  maxDelayMs: number;
  backoffMultiplier: number;
  timeoutMs: number;
  retryableErrors: string[];
  flakyTestThreshold: number;
}

export interface SecretMaskingConfig {
  enabled: boolean;
  patterns: Array<{
    name: string;
    regex: string;
    replacement: string;
    flags?: string;
  }>;
  customPatterns: string[];
  preserveLength: boolean;
  maskingChar: string;
}

export interface TelemetryEvent {
  eventType: 'extension_activation' | 'test_execution' | 'plan_generation' | 'error' | 'performance' | 'usage';
  timestamp: Date;
  sessionId: string;
  data: Record<string, any>;
  anonymized: boolean;
}

export interface ErrorReport {
  id: string;
  timestamp: Date;
  errorType: string;
  message: string;
  stackTrace?: string;
  context: Record<string, any>;
  severity: 'low' | 'medium' | 'high' | 'critical';
  sessionId: string;
  version: string;
}

export interface ProductionConfig {
  retryPolicy: RetryPolicy;
  secretMasking: SecretMaskingConfig;
  telemetry: {
    enabled: boolean;
    endpoint?: string;
    batchSize: number;
    flushIntervalMs: number;
    maxRetries: number;
  };
  errorReporting: {
    enabled: boolean;
    endpoint?: string;
    includeStackTrace: boolean;
    maxReportsPerSession: number;
  };
  performance: {
    enableMetrics: boolean;
    sampleRate: number;
    slowThresholdMs: number;
  };
}

export interface PerformanceMetrics {
  operation: string;
  duration: number;
  timestamp: Date;
  success: boolean;
  retryCount?: number;
  errorType?: string;
  metadata?: Record<string, any>;
}

export interface FlakyTestDetection {
  testId: string;
  failureCount: number;
  successCount: number;
  lastFailureTimestamp: Date;
  pattern: 'timeout' | 'intermittent' | 'flaky_element' | 'network' | 'unknown';
  confidence: number;
}

export interface TimeoutConfig {
  navigation: number;
  action: number;
  assertion: number;
  global: number;
  retryDelay: number;
}