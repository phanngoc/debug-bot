import { RetryPolicy, FlakyTestDetection, TimeoutConfig, PerformanceMetrics } from '../types';

export class RetryService {
  private flakyTests: Map<string, FlakyTestDetection> = new Map();
  private performanceMetrics: PerformanceMetrics[] = [];

  constructor(
    private retryPolicy: RetryPolicy,
    private timeoutConfig: TimeoutConfig
  ) {}

  async executeWithRetry<T>(
    operation: () => Promise<T>,
    operationId: string,
    context?: Record<string, any>
  ): Promise<T> {
    const startTime = Date.now();
    let lastError: Error | undefined;
    let attempt = 0;

    while (attempt < this.retryPolicy.maxAttempts) {
      attempt++;
      
      try {
        const result = await this.executeWithTimeout(operation, operationId);
        
        this.recordSuccess(operationId, attempt, Date.now() - startTime);
        this.updateFlakyTestDetection(operationId, true);
        
        return result;
      } catch (error) {
        lastError = error as Error;
        
        const shouldRetry = this.shouldRetry(error as Error, attempt);
        
        if (!shouldRetry || attempt >= this.retryPolicy.maxAttempts) {
          this.recordFailure(operationId, attempt, Date.now() - startTime, lastError);
          this.updateFlakyTestDetection(operationId, false);
          throw lastError;
        }

        const delay = this.calculateDelay(attempt);
        await this.sleep(delay);
      }
    }

    throw lastError || new Error('Max retry attempts exceeded');
  }

  private async executeWithTimeout<T>(
    operation: () => Promise<T>,
    operationId: string
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timeoutId = setTimeout(() => {
        reject(new Error(`Operation ${operationId} timed out after ${this.retryPolicy.timeoutMs}ms`));
      }, this.retryPolicy.timeoutMs);

      operation()
        .then(result => {
          clearTimeout(timeoutId);
          resolve(result);
        })
        .catch(error => {
          clearTimeout(timeoutId);
          reject(error);
        });
    });
  }

  private shouldRetry(error: Error, attemptNumber: number): boolean {
    if (attemptNumber >= this.retryPolicy.maxAttempts) {
      return false;
    }

    return this.retryPolicy.retryableErrors.some(retryableError => 
      error.message.toLowerCase().includes(retryableError.toLowerCase()) ||
      error.name.toLowerCase().includes(retryableError.toLowerCase())
    );
  }

  private calculateDelay(attemptNumber: number): number {
    const delay = this.retryPolicy.initialDelayMs * Math.pow(this.retryPolicy.backoffMultiplier, attemptNumber - 1);
    return Math.min(delay, this.retryPolicy.maxDelayMs);
  }

  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  private recordSuccess(operationId: string, retryCount: number, duration: number): void {
    this.performanceMetrics.push({
      operation: operationId,
      duration,
      timestamp: new Date(),
      success: true,
      retryCount: retryCount - 1
    });
  }

  private recordFailure(operationId: string, retryCount: number, duration: number, error: Error): void {
    this.performanceMetrics.push({
      operation: operationId,
      duration,
      timestamp: new Date(),
      success: false,
      retryCount: retryCount - 1,
      errorType: error.name,
      metadata: { message: error.message }
    });
  }

  private updateFlakyTestDetection(testId: string, success: boolean): void {
    let detection = this.flakyTests.get(testId);
    
    if (!detection) {
      detection = {
        testId,
        failureCount: 0,
        successCount: 0,
        lastFailureTimestamp: new Date(),
        pattern: 'unknown',
        confidence: 0
      };
      this.flakyTests.set(testId, detection);
    }

    if (success) {
      detection.successCount++;
    } else {
      detection.failureCount++;
      detection.lastFailureTimestamp = new Date();
    }

    detection.confidence = this.calculateFlakyConfidence(detection);
    detection.pattern = this.detectPattern(detection);
  }

  private calculateFlakyConfidence(detection: FlakyTestDetection): number {
    const totalRuns = detection.failureCount + detection.successCount;
    if (totalRuns < 3) return 0;

    const failureRate = detection.failureCount / totalRuns;
    
    if (failureRate >= this.retryPolicy.flakyTestThreshold && failureRate < 1.0) {
      return Math.min(100, (failureRate * 100) + (totalRuns * 5));
    }
    
    return 0;
  }

  private detectPattern(detection: FlakyTestDetection): FlakyTestDetection['pattern'] {
    const recentFailures = detection.failureCount;
    const recentSuccesses = detection.successCount;
    
    if (recentFailures > 0 && recentSuccesses > 0) {
      if (recentFailures > recentSuccesses * 2) {
        return 'timeout';
      } else if (Math.abs(recentFailures - recentSuccesses) <= 2) {
        return 'intermittent';
      } else {
        return 'flaky_element';
      }
    }
    
    return 'unknown';
  }

  isFlakyTest(testId: string): boolean {
    const detection = this.flakyTests.get(testId);
    return detection ? detection.confidence >= 60 : false;
  }

  getFlakyTests(): FlakyTestDetection[] {
    return Array.from(this.flakyTests.values())
      .filter(detection => detection.confidence >= 60)
      .sort((a, b) => b.confidence - a.confidence);
  }

  getPerformanceMetrics(): PerformanceMetrics[] {
    return [...this.performanceMetrics];
  }

  clearMetrics(): void {
    this.performanceMetrics = [];
  }

  getTimeoutForOperation(operationType: string): number {
    switch (operationType) {
      case 'navigation':
        return this.timeoutConfig.navigation;
      case 'action':
        return this.timeoutConfig.action;
      case 'assertion':
        return this.timeoutConfig.assertion;
      case 'retry':
        return this.timeoutConfig.retryDelay;
      default:
        return this.timeoutConfig.global;
    }
  }

  updateRetryPolicy(newPolicy: Partial<RetryPolicy>): void {
    this.retryPolicy = { ...this.retryPolicy, ...newPolicy };
  }

  updateTimeoutConfig(newConfig: Partial<TimeoutConfig>): void {
    this.timeoutConfig = { ...this.timeoutConfig, ...newConfig };
  }

  getRetryStatistics(): {
    totalOperations: number;
    successfulOperations: number;
    retriedOperations: number;
    averageRetryCount: number;
    averageDuration: number;
  } {
    const metrics = this.performanceMetrics;
    const totalOps = metrics.length;
    const successfulOps = metrics.filter(m => m.success).length;
    const retriedOps = metrics.filter(m => (m.retryCount || 0) > 0).length;
    
    const avgRetryCount = totalOps > 0 
      ? metrics.reduce((sum, m) => sum + (m.retryCount || 0), 0) / totalOps 
      : 0;
    
    const avgDuration = totalOps > 0 
      ? metrics.reduce((sum, m) => sum + m.duration, 0) / totalOps 
      : 0;

    return {
      totalOperations: totalOps,
      successfulOperations: successfulOps,
      retriedOperations: retriedOps,
      averageRetryCount: avgRetryCount,
      averageDuration: avgDuration
    };
  }
}