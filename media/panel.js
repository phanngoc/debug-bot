(function() {
    const vscode = acquireVsCodeApi();
    
    let currentIssue = null;
    let currentPlan = null;
    let planApprovalStatus = null; // null, 'approved', 'rejected'
    let testRuns = [];
    let artifacts = new Map(); // Map of testRunId -> artifacts
    let fixHints = [];
    let enhancedTimeline = [];
    
    // DOM elements
    const titleEl = document.getElementById('issue-title');
    const statusEl = document.getElementById('issue-status');
    const createdDateEl = document.getElementById('created-date');
    const filePathEl = document.getElementById('file-path');
    const lineNumberEl = document.getElementById('line-number');
    const gitBranchEl = document.getElementById('git-branch');
    const descriptionEl = document.getElementById('issue-description');
    const timelineEl = document.getElementById('timeline');
    
    const reproduceBtn = document.getElementById('reproduce-btn');
    const editBtn = document.getElementById('edit-btn');
    const closeBtn = document.getElementById('close-btn');
    
    // Plan preview elements
    const planPreviewEl = document.getElementById('plan-preview');
    const planTitleEl = document.getElementById('plan-title');
    const planDescriptionEl = document.getElementById('plan-description');
    const planEnvironmentEl = document.getElementById('plan-environment-details');
    const planStepsEl = document.getElementById('plan-steps-container');
    const stepCountEl = document.getElementById('step-count');
    const planJsonToggleEl = document.getElementById('plan-json-toggle');
    const planJsonContentEl = document.getElementById('plan-json-content');
    const approvalStatusEl = document.getElementById('approval-status');
    const planActionsEl = document.getElementById('plan-actions');
    
    const approvePlanBtn = document.getElementById('approve-plan-btn');
    const rejectPlanBtn = document.getElementById('reject-plan-btn');
    const regeneratePlanBtn = document.getElementById('regenerate-plan-btn');
    const executePlanBtn = document.getElementById('execute-plan-btn');
    
    // Test execution elements
    const testExecutionSection = document.getElementById('test-execution-section');
    const executionProgress = document.getElementById('execution-progress');
    const progressMessage = document.getElementById('progress-message');
    const progressFill = document.getElementById('progress-fill');
    const testRunsContainer = document.getElementById('test-runs-container');
    const emptyExecution = document.getElementById('empty-execution');
    const refreshTestRunsBtn = document.getElementById('refresh-test-runs-btn');
    
    // Fix hints elements
    const fixHintsSection = document.getElementById('fix-hints-section');
    const fixHintsContainer = document.getElementById('fix-hints-container');
    const emptyFixHints = document.getElementById('empty-fix-hints');
    const generateHintsBtn = document.getElementById('generate-hints-btn');
    
    // Event listeners
    reproduceBtn.addEventListener('click', () => {
        vscode.postMessage({
            command: 'reproduce',
            data: { issueId: currentIssue?.id }
        });
    });
    
    editBtn.addEventListener('click', () => {
        vscode.postMessage({
            command: 'edit',
            data: { issueId: currentIssue?.id }
        });
    });
    
    closeBtn.addEventListener('click', () => {
        vscode.postMessage({
            command: 'close',
            data: { issueId: currentIssue?.id }
        });
    });
    
    // Plan event listeners
    approvePlanBtn.addEventListener('click', () => {
        vscode.postMessage({
            command: 'approvePlan',
            data: { planId: currentPlan?.id }
        });
    });
    
    rejectPlanBtn.addEventListener('click', () => {
        const reason = prompt('Optional: Provide a reason for rejecting this plan:');
        vscode.postMessage({
            command: 'rejectPlan',
            data: { planId: currentPlan?.id, reason: reason || 'No reason provided' }
        });
    });
    
    regeneratePlanBtn.addEventListener('click', () => {
        vscode.postMessage({
            command: 'regeneratePlan',
            data: { issueId: currentIssue?.id }
        });
    });
    
    planJsonToggleEl.addEventListener('click', () => {
        const isHidden = planJsonContentEl.classList.contains('hidden');
        if (isHidden) {
            planJsonContentEl.classList.remove('hidden');
            planJsonToggleEl.textContent = 'Hide JSON';
        } else {
            planJsonContentEl.classList.add('hidden');
            planJsonToggleEl.textContent = 'Show JSON';
        }
    });
    
    // Test execution event listeners
    executePlanBtn.addEventListener('click', () => {
        showExecutionProgress();
        vscode.postMessage({
            command: 'executePlan',
            data: { planId: currentPlan?.id, issueId: currentIssue?.id }
        });
    });
    
    refreshTestRunsBtn.addEventListener('click', () => {
        vscode.postMessage({
            command: 'refreshTestRuns',
            data: { issueId: currentIssue?.id }
        });
    });
    
    // Fix hints event listeners
    generateHintsBtn.addEventListener('click', () => {
        generateHintsBtn.disabled = true;
        generateHintsBtn.textContent = 'Generating...';
        
        vscode.postMessage({
            command: 'generateFixHints',
            data: { issueId: currentIssue?.id }
        });
    });
    
    // Message handler
    window.addEventListener('message', event => {
        const message = event.data;
        
        switch (message.command) {
            case 'updateIssue':
                updateIssueDisplay(message.data);
                break;
            case 'updateTimeline':
                updateTimeline(message.data);
                break;
            case 'addTimelineEvent':
                addTimelineEvent(message.data);
                break;
            case 'showPlan':
                showPlanPreview(message.data.plan, message.data.showPreview);
                break;
            case 'planApproved':
                handlePlanApproved(message.data);
                break;
            case 'planRejected':
                handlePlanRejected(message.data);
                break;
            case 'updateTestRuns':
                updateTestRuns(message.data);
                break;
            case 'updateArtifacts':
                updateArtifacts(message.data);
                break;
            case 'executionProgress':
                updateExecutionProgress(message.data);
                break;
            case 'updateFixHints':
                updateFixHints(message.data);
                break;
        }
    });
    
    function updateIssueDisplay(issue) {
        currentIssue = issue;
        
        titleEl.textContent = issue.title;
        statusEl.textContent = issue.status;
        statusEl.className = `status ${issue.status}`;
        
        createdDateEl.textContent = formatDate(issue.createdAt);
        filePathEl.textContent = issue.filePath || '-';
        lineNumberEl.textContent = issue.lineNumber || '-';
        gitBranchEl.textContent = issue.gitBranch || '-';
        
        if (issue.description && issue.description.trim()) {
            descriptionEl.textContent = issue.description;
        } else {
            descriptionEl.textContent = 'No description provided.';
        }
        
        // Update button states based on issue status
        updateButtonStates(issue.status);
    }
    
    function updateButtonStates(status) {
        reproduceBtn.disabled = status === 'closed';
        closeBtn.disabled = status === 'closed';
        
        if (status === 'closed') {
            closeBtn.textContent = 'Reopen Issue';
        } else {
            closeBtn.textContent = 'Close Issue';
        }
    }
    
    function updateTimeline(events) {
        enhancedTimeline = events || [];
        timelineEl.innerHTML = '';
        
        if (!events || events.length === 0) {
            timelineEl.innerHTML = `
                <div class="empty-state">
                    No events yet. Click "Run Reproduce" to generate a reproduction plan.
                </div>
            `;
            return;
        }
        
        events.forEach(event => {
            addEnhancedTimelineEventToDOM(event);
        });
    }
    
    function addTimelineEvent(event) {
        // Remove empty state if it exists
        const emptyState = timelineEl.querySelector('.empty-state');
        if (emptyState) {
            emptyState.remove();
        }
        
        addEnhancedTimelineEventToDOM(event);
    }
    
    function addEnhancedTimelineEventToDOM(event) {
        const eventEl = document.createElement('div');
        eventEl.className = `timeline-item timeline-severity-${event.severity}`;
        
        // Add expandable class if event has additional details
        const hasExpandableContent = event.stackTrace || 
                                   (event.relatedArtifacts && event.relatedArtifacts.length > 0) ||
                                   (event.payload && event.payload !== '{}');
                                   
        if (hasExpandableContent) {
            eventEl.classList.add('expandable');
        }
        
        const expandedClass = event.expanded ? 'expanded' : '';
        eventEl.classList.add(expandedClass);
        
        let detailsHtml = '';
        if (hasExpandableContent && event.expanded) {
            detailsHtml = '<div class="timeline-details">';
            
            if (event.stackTrace) {
                detailsHtml += `<div class="timeline-stack-trace">${escapeHtml(event.stackTrace)}</div>`;
            }
            
            if (event.relatedArtifacts && event.relatedArtifacts.length > 0) {
                detailsHtml += `
                    <div class="timeline-artifacts">
                        <div class="timeline-artifacts-title">Related Artifacts:</div>
                        ${event.relatedArtifacts.map(artifact => `<div>• ${artifact}</div>`).join('')}
                    </div>
                `;
            }
            
            if (event.payload && event.payload !== '{}') {
                try {
                    const payload = typeof event.payload === 'string' ? JSON.parse(event.payload) : event.payload;
                    detailsHtml += `<div class="code">${JSON.stringify(payload, null, 2)}</div>`;
                } catch (e) {
                    detailsHtml += `<div class="code">${event.payload}</div>`;
                }
            }
            
            detailsHtml += '</div>';
        }
        
        const eventIcon = event.icon || getEventIcon(event.eventType);
        const expandIcon = hasExpandableContent ? (event.expanded ? '▼' : '▶') : '';
        
        eventEl.innerHTML = `
            <div class="timeline-time">${formatDate(event.timestamp)}</div>
            <div class="timeline-content">
                <span class="timeline-event-icon">${eventIcon}</span>
                <strong>${formatEventType(event.eventType)}${expandIcon ? ` ${expandIcon}` : ''}:</strong> ${event.message}
                ${detailsHtml}
            </div>
        `;
        
        // Add click handler for expandable events
        if (hasExpandableContent) {
            eventEl.addEventListener('click', () => {
                vscode.postMessage({
                    command: 'toggleTimelineEvent',
                    data: { eventId: event.id }
                });
            });
        }
        
        timelineEl.appendChild(eventEl);
    }
    
    function getEventIcon(eventType) {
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
    
    function formatEventType(eventType) {
        const typeMap = {
            'issue_created': 'Created',
            'plan_generated': 'Plan Generated',
            'plan_approved': 'Plan Approved',
            'plan_rejected': 'Plan Rejected',
            'run_started': 'Execution Started',
            'run_finished': 'Execution Completed',
            'hint_generated': 'Fix Hints Generated',
            'error': 'Error',
            'step': 'Step',
            'assertion': 'Assertion',
            'info': 'Info'
        };
        return typeMap[eventType] || eventType;
    }
    
    function formatDate(dateString) {
        const date = new Date(dateString);
        return date.toLocaleString();
    }
    
    function showPlanPreview(plan, showPreview = true) {
        currentPlan = plan;
        
        if (!plan || !showPreview) {
            planPreviewEl.classList.add('hidden');
            return;
        }
        
        // Update plan display
        planTitleEl.textContent = plan.title;
        planDescriptionEl.textContent = plan.description;
        
        // Update environment details
        planEnvironmentEl.innerHTML = `
            <strong>Base URL:</strong> ${plan.environment.baseUrl}<br>
            <strong>Browser:</strong> ${plan.environment.browser || 'chromium'}<br>
            <strong>Viewport:</strong> ${plan.environment.viewport.width}x${plan.environment.viewport.height}<br>
            <strong>Headless:</strong> ${plan.environment.headless ? 'Yes' : 'No'}
        `;
        
        // Update steps
        stepCountEl.textContent = `${plan.steps.length} steps`;
        planStepsEl.innerHTML = '';
        
        plan.steps.forEach((step, index) => {
            const stepEl = document.createElement('div');
            stepEl.className = 'plan-step';
            
            let stepDetails = '';
            if (step.selector) {
                stepDetails += `<div class="step-details">Selector: <span class="step-selector">${step.selector}</span></div>`;
            }
            if (step.value) {
                stepDetails += `<div class="step-details">Value: ${step.value}</div>`;
            }
            if (step.timeout) {
                stepDetails += `<div class="step-details">Timeout: ${step.timeout}ms</div>`;
            }
            if (step.expected) {
                stepDetails += `<div class="step-details">Expected: ${step.expected}</div>`;
            }
            
            stepEl.innerHTML = `
                <div class="step-number">${index + 1}</div>
                <div class="step-content">
                    <div class="step-type">${step.type}</div>
                    <div class="step-description">${step.description}</div>
                    ${stepDetails}
                </div>
            `;
            
            planStepsEl.appendChild(stepEl);
        });
        
        // Update JSON content
        planJsonContentEl.textContent = JSON.stringify(plan, null, 2);
        
        // Reset approval status
        planApprovalStatus = null;
        updatePlanApprovalDisplay();
        
        // Show the plan preview
        planPreviewEl.classList.remove('hidden');
    }
    
    function handlePlanApproved(data) {
        planApprovalStatus = 'approved';
        updatePlanApprovalDisplay();
    }
    
    function handlePlanRejected(data) {
        planApprovalStatus = 'rejected';
        updatePlanApprovalDisplay();
        
        // Hide the plan preview after a short delay
        setTimeout(() => {
            planPreviewEl.classList.add('hidden');
        }, 3000);
    }
    
    function updatePlanApprovalDisplay() {
        if (planApprovalStatus === 'approved') {
            approvalStatusEl.className = 'approval-status approved';
            approvalStatusEl.textContent = '✓ Plan approved and ready for execution';
            approvalStatusEl.classList.remove('hidden');
            planActionsEl.classList.add('hidden');
            
            // Show execute button and test execution section
            executePlanBtn.style.display = 'inline-block';
            testExecutionSection.classList.remove('hidden');
        } else if (planApprovalStatus === 'rejected') {
            approvalStatusEl.className = 'approval-status rejected';
            approvalStatusEl.textContent = '✗ Plan rejected. Generate a new plan to continue.';
            approvalStatusEl.classList.remove('hidden');
            planActionsEl.classList.add('hidden');
            
            // Hide execute button
            executePlanBtn.style.display = 'none';
        } else {
            approvalStatusEl.classList.add('hidden');
            planActionsEl.classList.remove('hidden');
            
            // Hide execute button
            executePlanBtn.style.display = 'none';
        }
    }
    
    function updateTestRuns(runs) {
        testRuns = runs || [];
        renderTestRuns();
    }
    
    function updateArtifacts(artifactData) {
        artifacts.clear();
        if (artifactData && Array.isArray(artifactData)) {
            artifactData.forEach(item => {
                artifacts.set(item.testRunId, item.artifacts);
            });
        }
        renderTestRuns(); // Re-render to include artifacts
    }
    
    function renderTestRuns() {
        if (testRuns.length === 0) {
            testRunsContainer.innerHTML = '<div class="empty-execution">No test runs yet. Approve and execute a plan to see results here.</div>';
            return;
        }
        
        emptyExecution.style.display = 'none';
        
        const html = testRuns.map(run => {
            const runArtifacts = artifacts.get(run.id) || [];
            return createTestRunHTML(run, runArtifacts);
        }).join('');
        
        testRunsContainer.innerHTML = html;
        
        // Add event listeners for artifact interactions
        bindArtifactEventListeners();
    }
    
    function createTestRunHTML(run, runArtifacts) {
        const errorSection = run.errorMessage ? 
            `<div class="test-run-error">Error: ${escapeHtml(run.errorMessage)}</div>` : '';
        
        const artifactsSection = runArtifacts.length > 0 ?
            `<div class="artifacts-section">
                <div class="artifacts-title">Artifacts (${runArtifacts.length})</div>
                <div class="artifact-list">
                    ${runArtifacts.map(artifact => createArtifactHTML(artifact)).join('')}
                </div>
            </div>` : '';
        
        return `
            <div class="test-run" data-run-id="${run.id}">
                <div class="test-run-header">
                    <div class="test-run-status">
                        <span class="status-icon">${run.statusIcon}</span>
                        <span>${run.status.charAt(0).toUpperCase() + run.status.slice(1)}</span>
                    </div>
                    <div class="test-run-duration">${run.durationFormatted || 'No duration'}</div>
                </div>
                <div class="test-run-details">
                    Started: ${formatDate(run.startedAt)}
                    ${run.completedAt ? ` | Completed: ${formatDate(run.completedAt)}` : ''}
                    ${run.runner ? ` | Runner: ${run.runner}` : ''}
                </div>
                ${errorSection}
                ${artifactsSection}
            </div>
        `;
    }
    
    function createArtifactHTML(artifact) {
        const isTrace = artifact.type === 'trace';
        const clickAction = isTrace ? 'openTrace' : 'downloadArtifact';
        
        return `
            <div class="artifact-item" data-artifact-path="${artifact.filePath}" data-action="${clickAction}">
                <span class="artifact-icon">${artifact.icon}</span>
                <span>${artifact.type}</span>
                ${artifact.sizeFormatted ? `<span class="artifact-size">(${artifact.sizeFormatted})</span>` : ''}
                ${isTrace ? '<button class="trace-viewer-btn">Open Trace</button>' : ''}
            </div>
        `;
    }
    
    function bindArtifactEventListeners() {
        document.querySelectorAll('.artifact-item').forEach(item => {
            item.addEventListener('click', () => {
                const artifactPath = item.dataset.artifactPath;
                const action = item.dataset.action;
                
                if (action === 'openTrace') {
                    vscode.postMessage({
                        command: 'openTrace',
                        data: { tracePath: artifactPath }
                    });
                } else if (action === 'downloadArtifact') {
                    vscode.postMessage({
                        command: 'downloadArtifact',
                        data: { artifactPath: artifactPath }
                    });
                }
            });
        });
    }
    
    function showExecutionProgress() {
        executionProgress.classList.remove('hidden');
        progressMessage.textContent = 'Starting test execution...';
        progressFill.style.width = '0%';
    }
    
    function updateExecutionProgress(data) {
        if (!data) return;
        
        progressMessage.textContent = data.message || 'Executing...';
        
        if (data.currentStep && data.totalSteps) {
            const percentage = Math.round((data.currentStep / data.totalSteps) * 100);
            progressFill.style.width = `${percentage}%`;
        }
        
        if (data.status === 'completed' || data.status === 'failed') {
            setTimeout(() => {
                executionProgress.classList.add('hidden');
                // Refresh test runs to show new results
                vscode.postMessage({
                    command: 'refreshTestRuns',
                    data: { issueId: currentIssue?.id }
                });
            }, 2000);
        }
    }
    
    function updateFixHints(hints) {
        fixHints = hints || [];
        renderFixHints();
        
        // Show/hide fix hints section based on content
        if (fixHints.length > 0) {
            fixHintsSection.classList.remove('hidden');
        }
        
        // Re-enable generate button
        generateHintsBtn.disabled = false;
        generateHintsBtn.textContent = 'Generate Hints';
    }
    
    function renderFixHints() {
        if (fixHints.length === 0) {
            fixHintsContainer.innerHTML = '<div class="empty-fix-hints">No fix hints available. Generate hints from failed test runs to see suggestions here.</div>';
            return;
        }
        
        const html = fixHints.map(hint => createFixHintHTML(hint)).join('');
        fixHintsContainer.innerHTML = html;
        
        // Add event listeners for fix hint interactions
        bindFixHintEventListeners();
    }
    
    function createFixHintHTML(hint) {
        const priorityClass = `fix-hint-priority ${hint.priority}`;
        const confidencePercent = Math.round(hint.confidence * 100);
        
        return `
            <div class="fix-hint-item" data-hint-id="${hint.id}">
                <div class="fix-hint-header">
                    <h4 class="fix-hint-title">${escapeHtml(hint.title)}</h4>
                    <div>
                        <span class="${priorityClass}">${hint.priority}</span>
                        <span class="fix-hint-category">${hint.category}</span>
                    </div>
                </div>
                
                <div class="fix-hint-description">
                    ${escapeHtml(hint.description)}
                </div>
                
                <div class="fix-hint-confidence">
                    Confidence: ${confidencePercent}%
                </div>
                
                <div class="fix-hint-recommendation">
                    <strong>Recommendation:</strong><br>
                    ${escapeHtml(hint.recommendation)}
                </div>
                
                <div class="fix-hint-actions">
                    <button class="fix-hint-btn primary" data-action="apply" data-hint-id="${hint.id}">
                        ${hint.actionText}
                    </button>
                    <button class="fix-hint-btn" data-action="copy" data-hint-id="${hint.id}">
                        Copy to Clipboard
                    </button>
                </div>
            </div>
        `;
    }
    
    function bindFixHintEventListeners() {
        document.querySelectorAll('.fix-hint-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const action = btn.dataset.action;
                const hintId = btn.dataset.hintId;
                
                if (action === 'apply') {
                    vscode.postMessage({
                        command: 'applyFixHint',
                        data: { hintId: hintId }
                    });
                } else if (action === 'copy') {
                    copyFixHintToClipboard(hintId);
                }
            });
        });
    }
    
    function copyFixHintToClipboard(hintId) {
        const hint = fixHints.find(h => h.id === hintId);
        if (!hint) return;
        
        const text = `${hint.title}\n\n${hint.recommendation}`;
        
        // Use the Clipboard API if available, otherwise fall back to execCommand
        if (navigator.clipboard && window.isSecureContext) {
            navigator.clipboard.writeText(text).then(() => {
                showTemporaryMessage('Fix hint copied to clipboard!');
            }).catch(() => {
                fallbackCopyToClipboard(text);
            });
        } else {
            fallbackCopyToClipboard(text);
        }
    }
    
    function fallbackCopyToClipboard(text) {
        const textArea = document.createElement('textarea');
        textArea.value = text;
        textArea.style.position = 'fixed';
        textArea.style.opacity = '0';
        document.body.appendChild(textArea);
        textArea.select();
        try {
            document.execCommand('copy');
            showTemporaryMessage('Fix hint copied to clipboard!');
        } catch (err) {
            console.error('Failed to copy to clipboard:', err);
            showTemporaryMessage('Failed to copy to clipboard');
        }
        document.body.removeChild(textArea);
    }
    
    function showTemporaryMessage(message) {
        // Create temporary message element
        const messageEl = document.createElement('div');
        messageEl.textContent = message;
        messageEl.style.cssText = `
            position: fixed;
            top: 20px;
            right: 20px;
            background-color: var(--vscode-notifications-background);
            color: var(--vscode-notifications-foreground);
            border: 1px solid var(--vscode-notifications-border);
            border-radius: 4px;
            padding: 10px 15px;
            z-index: 1000;
            font-size: 0.9rem;
            box-shadow: 0 2px 8px rgba(0,0,0,0.2);
        `;
        
        document.body.appendChild(messageEl);
        
        // Remove after 3 seconds
        setTimeout(() => {
            if (document.body.contains(messageEl)) {
                document.body.removeChild(messageEl);
            }
        }, 3000);
    }
    
    function escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }
    
    // Request initial data
    vscode.postMessage({
        command: 'ready'
    });
})();