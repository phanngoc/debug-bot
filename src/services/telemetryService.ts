import { TelemetryEvent, ErrorReport, ProductionConfig, PerformanceMetrics } from '../types';
import { SecretMaskingService } from './secretMaskingService';

export class TelemetryService {
  private sessionId: string;
  private eventQueue: TelemetryEvent[] = [];
  private errorQueue: ErrorReport[] = [];
  private flushTimer: NodeJS.Timeout | null = null;
  private sessionStartTime: Date;
  private errorCount: number = 0;
  private version: string;

  constructor(
    private config: ProductionConfig,
    private secretMaskingService: SecretMaskingService,
    version: string = '1.0.0'
  ) {
    this.sessionId = this.generateSessionId();
    this.sessionStartTime = new Date();
    this.version = version;
    this.startFlushTimer();
    this.trackEvent('extension_activation', {
      timestamp: this.sessionStartTime,
      version: this.version
    });
  }

  trackEvent(eventType: TelemetryEvent['eventType'], data: Record<string, any>): void {
    if (!this.config.telemetry.enabled) {
      return;
    }

    const anonymizedData = this.anonymizeData(data);
    
    const event: TelemetryEvent = {
      eventType,
      timestamp: new Date(),
      sessionId: this.sessionId,
      data: anonymizedData,
      anonymized: true
    };

    this.eventQueue.push(event);

    if (this.eventQueue.length >= this.config.telemetry.batchSize) {
      this.flushEvents();
    }
  }

  trackError(error: Error, context: Record<string, any> = {}): void {
    if (!this.config.errorReporting.enabled) {
      return;
    }

    if (this.errorCount >= this.config.errorReporting.maxReportsPerSession) {
      return;
    }

    const anonymizedContext = this.anonymizeData(context);
    const maskedStackTrace = error.stack ? 
      this.secretMaskingService.maskStackTrace(error.stack) : 
      undefined;

    const errorReport: ErrorReport = {
      id: this.generateErrorId(),
      timestamp: new Date(),
      errorType: error.name,
      message: this.secretMaskingService.maskSecrets(error.message),
      stackTrace: this.config.errorReporting.includeStackTrace ? maskedStackTrace : undefined,
      context: anonymizedContext,
      severity: this.classifyErrorSeverity(error),
      sessionId: this.sessionId,
      version: this.version
    };

    this.errorQueue.push(errorReport);
    this.errorCount++;

    this.trackEvent('error', {
      errorType: error.name,
      severity: errorReport.severity,
      hasStackTrace: !!errorReport.stackTrace
    });
  }

  trackPerformance(metrics: PerformanceMetrics): void {
    if (!this.config.performance.enableMetrics) {
      return;
    }

    if (Math.random() > this.config.performance.sampleRate) {
      return;
    }

    const isSlowOperation = metrics.duration > this.config.performance.slowThresholdMs;

    this.trackEvent('performance', {
      operation: metrics.operation,
      duration: metrics.duration,
      success: metrics.success,
      retryCount: metrics.retryCount,
      errorType: metrics.errorType,
      slow: isSlowOperation,
      metadata: this.anonymizeData(metrics.metadata || {})
    });
  }

  trackUsage(feature: string, action: string, metadata: Record<string, any> = {}): void {
    this.trackEvent('usage', {
      feature,
      action,
      metadata: this.anonymizeData(metadata)
    });
  }

  trackTestExecution(testData: {
    planId: string;
    duration: number;
    success: boolean;
    stepCount: number;
    retryCount: number;
    errorType?: string;
    hasArtifacts: boolean;
  }): void {
    this.trackEvent('test_execution', {
      planId: this.anonymizeString(testData.planId),
      duration: testData.duration,
      success: testData.success,
      stepCount: testData.stepCount,
      retryCount: testData.retryCount,
      errorType: testData.errorType,
      hasArtifacts: testData.hasArtifacts
    });
  }

  trackPlanGeneration(planData: {
    success: boolean;
    duration: number;
    stepCount: number;
    issueType: string;
    hasGitContext: boolean;
    claudeModel: string;
  }): void {
    this.trackEvent('plan_generation', {
      success: planData.success,
      duration: planData.duration,
      stepCount: planData.stepCount,
      issueType: planData.issueType,
      hasGitContext: planData.hasGitContext,
      claudeModel: planData.claudeModel
    });
  }

  getSessionStatistics(): {
    sessionId: string;
    sessionDuration: number;
    eventsTracked: number;
    errorsReported: number;
    sessionStartTime: Date;
  } {
    return {
      sessionId: this.sessionId,
      sessionDuration: Date.now() - this.sessionStartTime.getTime(),
      eventsTracked: this.eventQueue.length,
      errorsReported: this.errorCount,
      sessionStartTime: this.sessionStartTime
    };
  }

  async flushEvents(): Promise<void> {
    if (this.eventQueue.length === 0 && this.errorQueue.length === 0) {
      return;
    }

    const eventsToSend = [...this.eventQueue];
    const errorsToSend = [...this.errorQueue];
    
    this.eventQueue = [];
    this.errorQueue = [];

    try {
      if (this.config.telemetry.endpoint && eventsToSend.length > 0) {
        await this.sendTelemetryData(this.config.telemetry.endpoint, eventsToSend);
      }

      if (this.config.errorReporting.endpoint && errorsToSend.length > 0) {
        await this.sendErrorReports(this.config.errorReporting.endpoint, errorsToSend);
      }
    } catch (error) {
      console.error('Failed to send telemetry data:', error);
      
      if (eventsToSend.length < 100) {
        this.eventQueue.unshift(...eventsToSend);
      }
      if (errorsToSend.length < 20) {
        this.errorQueue.unshift(...errorsToSend);
      }
    }
  }

  private async sendTelemetryData(endpoint: string, events: TelemetryEvent[]): Promise<void> {
    let retries = 0;
    const maxRetries = this.config.telemetry.maxRetries;

    while (retries < maxRetries) {
      try {
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': `DebugBot/${this.version}`
          },
          body: JSON.stringify({
            events,
            sessionId: this.sessionId,
            version: this.version,
            timestamp: new Date().toISOString()
          })
        });

        if (response.ok) {
          return;
        }

        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      } catch (error) {
        retries++;
        if (retries >= maxRetries) {
          throw error;
        }
        await this.sleep(Math.pow(2, retries) * 1000);
      }
    }
  }

  private async sendErrorReports(endpoint: string, errors: ErrorReport[]): Promise<void> {
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': `DebugBot/${this.version}`
        },
        body: JSON.stringify({
          errors,
          sessionId: this.sessionId,
          version: this.version,
          timestamp: new Date().toISOString()
        })
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }
    } catch (error) {
      console.error('Failed to send error reports:', error);
      throw error;
    }
  }

  private anonymizeData(data: Record<string, any>): Record<string, any> {
    const anonymized: Record<string, any> = {};

    for (const [key, value] of Object.entries(data)) {
      if (this.isSensitiveKey(key)) {
        anonymized[key] = '[ANONYMIZED]';
      } else if (typeof value === 'string') {
        anonymized[key] = this.secretMaskingService.maskSecrets(value);
      } else if (Array.isArray(value)) {
        anonymized[key] = value.map(item => 
          typeof item === 'string' ? this.secretMaskingService.maskSecrets(item) : item
        );
      } else if (value && typeof value === 'object') {
        anonymized[key] = this.anonymizeData(value);
      } else {
        anonymized[key] = value;
      }
    }

    return anonymized;
  }

  private anonymizeString(input: string): string {
    const hash = this.simpleHash(input);
    return `anon_${hash.toString(36)}`;
  }

  private simpleHash(str: string): number {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      const char = str.charCodeAt(i);
      hash = ((hash << 5) - hash) + char;
      hash = hash & hash;
    }
    return Math.abs(hash);
  }

  private isSensitiveKey(key: string): boolean {
    const sensitiveKeys = [
      'username', 'email', 'userId', 'filePath', 'workspaceRoot',
      'gitCommit', 'gitBranch', 'claudeApiKey', 'url', 'path',
      'hostname', 'ip', 'address', 'location'
    ];

    return sensitiveKeys.some(sensitiveKey => 
      key.toLowerCase().includes(sensitiveKey.toLowerCase())
    );
  }

  private classifyErrorSeverity(error: Error): ErrorReport['severity'] {
    const message = error.message.toLowerCase();
    const name = error.name.toLowerCase();

    if (name.includes('syntax') || name.includes('reference') || message.includes('critical')) {
      return 'critical';
    }

    if (name.includes('timeout') || name.includes('network') || message.includes('failed')) {
      return 'high';
    }

    if (name.includes('warning') || message.includes('deprecated')) {
      return 'low';
    }

    return 'medium';
  }

  private generateSessionId(): string {
    return `session_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  private generateErrorId(): string {
    return `error_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  private startFlushTimer(): void {
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
    }

    this.flushTimer = setInterval(() => {
      this.flushEvents().catch(error => {
        console.error('Failed to flush telemetry data:', error);
      });
    }, this.config.telemetry.flushIntervalMs);
  }

  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  updateConfig(newConfig: Partial<ProductionConfig>): void {
    this.config = { ...this.config, ...newConfig };
    
    if (newConfig.telemetry?.flushIntervalMs) {
      this.startFlushTimer();
    }
  }

  getConfig(): ProductionConfig {
    return { ...this.config };
  }

  dispose(): void {
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }

    this.flushEvents().catch(error => {
      console.error('Failed to flush telemetry data on dispose:', error);
    });
  }

  isEnabled(): boolean {
    return this.config.telemetry.enabled || this.config.errorReporting.enabled;
  }

  getTelemetryStatus(): {
    telemetryEnabled: boolean;
    errorReportingEnabled: boolean;
    performanceMetricsEnabled: boolean;
    queuedEvents: number;
    queuedErrors: number;
    sessionId: string;
  } {
    return {
      telemetryEnabled: this.config.telemetry.enabled,
      errorReportingEnabled: this.config.errorReporting.enabled,
      performanceMetricsEnabled: this.config.performance.enableMetrics,
      queuedEvents: this.eventQueue.length,
      queuedErrors: this.errorQueue.length,
      sessionId: this.sessionId
    };
  }
}