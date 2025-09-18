import { SecretMaskingConfig } from '../types';

export class SecretMaskingService {
  private defaultPatterns = [
    {
      name: 'API Key',
      regex: '\\b[Aa][Pp][Ii][_\\-]?[Kk][Ee][Yy][_\\-]?[\\s:=]?["\']?([A-Za-z0-9_\\-]{16,})["\']?',
      replacement: 'API_KEY_***',
      flags: 'gi'
    },
    {
      name: 'Bearer Token',
      regex: '[Bb]earer[\\s]+([A-Za-z0-9_\\-\\.]{20,})',
      replacement: 'Bearer ***',
      flags: 'gi'
    },
    {
      name: 'JWT Token',
      regex: 'ey[A-Za-z0-9_\\-]+\\.ey[A-Za-z0-9_\\-]+\\.[A-Za-z0-9_\\-]*',
      replacement: 'JWT_TOKEN_***',
      flags: 'g'
    },
    {
      name: 'Password',
      regex: '\\b[Pp]assword[_\\-]?[\\s:=]?["\']?([^\\s"\'\\n]{6,})["\']?',
      replacement: 'password=***',
      flags: 'gi'
    },
    {
      name: 'Secret',
      regex: '\\b[Ss]ecret[_\\-]?[\\s:=]?["\']?([A-Za-z0-9_\\-]{8,})["\']?',
      replacement: 'secret=***',
      flags: 'gi'
    },
    {
      name: 'Token',
      regex: '\\b[Tt]oken[_\\-]?[\\s:=]?["\']?([A-Za-z0-9_\\-]{16,})["\']?',
      replacement: 'token=***',
      flags: 'gi'
    },
    {
      name: 'Private Key',
      regex: '-----BEGIN [A-Z ]+PRIVATE KEY-----[\\s\\S]*?-----END [A-Z ]+PRIVATE KEY-----',
      replacement: '-----BEGIN PRIVATE KEY-----\n***MASKED***\n-----END PRIVATE KEY-----',
      flags: 'g'
    },
    {
      name: 'Database URL',
      regex: '\\b(postgresql|mysql|mongodb)://[^:\\s]+:[^@\\s]+@[^\\s]+',
      replacement: '$1://***:***@***',
      flags: 'gi'
    },
    {
      name: 'AWS Access Key',
      regex: '\\b(AKIA[0-9A-Z]{16})',
      replacement: 'AKIA***',
      flags: 'g'
    },
    {
      name: 'GitHub Token',
      regex: '\\b(gh[pousr]_[A-Za-z0-9_]{36,255})',
      replacement: 'gh*_***',
      flags: 'g'
    },
    {
      name: 'SSH Private Key',
      regex: '-----BEGIN OPENSSH PRIVATE KEY-----[\\s\\S]*?-----END OPENSSH PRIVATE KEY-----',
      replacement: '-----BEGIN OPENSSH PRIVATE KEY-----\n***MASKED***\n-----END OPENSSH PRIVATE KEY-----',
      flags: 'g'
    },
    {
      name: 'Credit Card',
      regex: '\\b(?:4[0-9]{12}(?:[0-9]{3})?|5[1-5][0-9]{14}|3[47][0-9]{13}|3[0-9]{13}|6(?:011|5[0-9]{2})[0-9]{12})\\b',
      replacement: '****-****-****-****',
      flags: 'g'
    },
    {
      name: 'Email Password',
      regex: '\\b[Ee]mail[_\\-]?[Pp]assword[_\\-]?[\\s:=]?["\']?([^\\s"\'\\n]{6,})["\']?',
      replacement: 'email_password=***',
      flags: 'gi'
    },
    {
      name: 'OAuth Secret',
      regex: '\\b[Oo][Aa]uth[_\\-]?[Ss]ecret[_\\-]?[\\s:=]?["\']?([A-Za-z0-9_\\-]{20,})["\']?',
      replacement: 'oauth_secret=***',
      flags: 'gi'
    },
    {
      name: 'Webhook URL',
      regex: 'https://hooks\\.[^\\s]+/[A-Za-z0-9_\\-/]+',
      replacement: 'https://hooks.***/***',
      flags: 'g'
    }
  ];

  constructor(private config: SecretMaskingConfig) {}

  maskSecrets(content: string): string {
    if (!this.config.enabled) {
      return content;
    }

    let maskedContent = content;

    const allPatterns = [
      ...this.defaultPatterns,
      ...this.config.patterns,
      ...this.config.customPatterns.map(pattern => ({
        name: 'Custom',
        regex: pattern,
        replacement: this.generateMask('***'),
        flags: 'gi'
      }))
    ];

    for (const pattern of allPatterns) {
      try {
        const regex = new RegExp(pattern.regex, pattern.flags || 'g');
        maskedContent = maskedContent.replace(regex, (match, ...groups) => {
          if (this.config.preserveLength && groups.length > 0) {
            const secretPart = groups[0];
            const maskedSecret = this.config.maskingChar.repeat(secretPart.length);
            return match.replace(secretPart, maskedSecret);
          }
          return pattern.replacement;
        });
      } catch (error) {
        console.error(`Error applying secret masking pattern ${pattern.name}:`, error);
      }
    }

    return maskedContent;
  }

  maskSecretsInObject(obj: any): any {
    if (!this.config.enabled) {
      return obj;
    }

    if (typeof obj === 'string') {
      return this.maskSecrets(obj);
    }

    if (Array.isArray(obj)) {
      return obj.map(item => this.maskSecretsInObject(item));
    }

    if (obj && typeof obj === 'object') {
      const masked: any = {};
      for (const [key, value] of Object.entries(obj)) {
        if (this.isSensitiveKey(key)) {
          masked[key] = this.generateMask(typeof value === 'string' ? value : '***');
        } else {
          masked[key] = this.maskSecretsInObject(value);
        }
      }
      return masked;
    }

    return obj;
  }

  maskEnvironmentVariables(env: Record<string, string>): Record<string, string> {
    if (!this.config.enabled) {
      return env;
    }

    const sensitiveEnvKeys = [
      'password', 'secret', 'key', 'token', 'auth', 'api',
      'client_secret', 'private_key', 'oauth', 'webhook'
    ];

    const maskedEnv: Record<string, string> = {};

    for (const [key, value] of Object.entries(env)) {
      const isKeywordSensitive = sensitiveEnvKeys.some(keyword => 
        key.toLowerCase().includes(keyword)
      );

      if (isKeywordSensitive) {
        maskedEnv[key] = this.generateMask(value);
      } else {
        maskedEnv[key] = this.maskSecrets(value);
      }
    }

    return maskedEnv;
  }

  maskHttpHeaders(headers: Record<string, string>): Record<string, string> {
    if (!this.config.enabled) {
      return headers;
    }

    const sensitiveHeaders = [
      'authorization', 'x-api-key', 'x-auth-token', 'cookie',
      'x-access-token', 'x-secret-key', 'authentication'
    ];

    const maskedHeaders: Record<string, string> = {};

    for (const [key, value] of Object.entries(headers)) {
      if (sensitiveHeaders.includes(key.toLowerCase())) {
        maskedHeaders[key] = this.generateMask(value);
      } else {
        maskedHeaders[key] = this.maskSecrets(value);
      }
    }

    return maskedHeaders;
  }

  maskCommandLineArgs(args: string[]): string[] {
    if (!this.config.enabled) {
      return args;
    }

    return args.map((arg, index) => {
      if (this.isPreviousArgSensitive(args, index)) {
        return this.generateMask(arg);
      }
      return this.maskSecrets(arg);
    });
  }

  maskStackTrace(stackTrace: string): string {
    if (!this.config.enabled) {
      return stackTrace;
    }

    let masked = this.maskSecrets(stackTrace);
    
    masked = masked.replace(/at .+\/node_modules\/.+/g, 'at [node_modules]/***');
    
    masked = masked.replace(/\/Users\/[^\/\s]+/g, '/Users/***');
    masked = masked.replace(/\/home\/[^\/\s]+/g, '/home/***');
    masked = masked.replace(/C:\\Users\\[^\\s]+/g, 'C:\\Users\\***');

    return masked;
  }

  private isSensitiveKey(key: string): boolean {
    const sensitiveKeys = [
      'password', 'secret', 'key', 'token', 'auth', 'credential',
      'private', 'confidential', 'sensitive', 'api_key', 'oauth'
    ];

    return sensitiveKeys.some(sensitiveKey => 
      key.toLowerCase().includes(sensitiveKey)
    );
  }

  private isPreviousArgSensitive(args: string[], currentIndex: number): boolean {
    if (currentIndex === 0) return false;

    const previousArg = args[currentIndex - 1];
    const sensitiveFlags = [
      '--password', '--secret', '--key', '--token', '--auth',
      '-p', '--api-key', '--client-secret', '--private-key'
    ];

    return sensitiveFlags.some(flag => 
      previousArg.toLowerCase().includes(flag.toLowerCase())
    );
  }

  private generateMask(originalValue: string): string {
    if (this.config.preserveLength && originalValue.length > 0) {
      return this.config.maskingChar.repeat(originalValue.length);
    }
    return '***';
  }

  addCustomPattern(name: string, regex: string, replacement: string, flags?: string): void {
    this.config.patterns.push({
      name,
      regex,
      replacement,
      flags
    });
  }

  removeCustomPattern(name: string): void {
    this.config.patterns = this.config.patterns.filter(pattern => pattern.name !== name);
  }

  updateConfig(newConfig: Partial<SecretMaskingConfig>): void {
    this.config = { ...this.config, ...newConfig };
  }

  getConfig(): SecretMaskingConfig {
    return { ...this.config };
  }

  detectPotentialSecrets(content: string): Array<{ pattern: string; matches: string[] }> {
    const detectedSecrets: Array<{ pattern: string; matches: string[] }> = [];

    for (const pattern of this.defaultPatterns) {
      try {
        const regex = new RegExp(pattern.regex, pattern.flags || 'g');
        const matches = Array.from(content.matchAll(regex), match => match[0]);
        
        if (matches.length > 0) {
          detectedSecrets.push({
            pattern: pattern.name,
            matches: matches.slice(0, 10)
          });
        }
      } catch (error) {
        console.error(`Error detecting secrets with pattern ${pattern.name}:`, error);
      }
    }

    return detectedSecrets;
  }

  validateConfiguration(): { valid: boolean; errors: string[] } {
    const errors: string[] = [];

    if (!this.config.maskingChar || this.config.maskingChar.length === 0) {
      errors.push('Masking character cannot be empty');
    }

    for (const pattern of this.config.patterns) {
      try {
        new RegExp(pattern.regex, pattern.flags || 'g');
      } catch (error) {
        errors.push(`Invalid regex pattern "${pattern.name}": ${error}`);
      }
    }

    for (const customPattern of this.config.customPatterns) {
      try {
        new RegExp(customPattern, 'gi');
      } catch (error) {
        errors.push(`Invalid custom regex pattern: ${error}`);
      }
    }

    return {
      valid: errors.length === 0,
      errors
    };
  }
}