import React, { useMemo, useState } from 'react';
import { isNegativeOption } from '../../../shared/agent-prompt';
import { showPermissionTerminal } from '../../lib/permission-consent';
import { PromptAnswers } from '../notifications/PromptAnswers';
import { focusApprovals, type FocusApproval, type FocusApprovalAgent } from '../../lib/presence/focus-approvals';
import { useNotificationStore } from '../../stores/notification-store';
import { useTerminalStore } from '../../stores/terminal-store';
import './FocusApprovals.css';

export interface FocusApprovalsProps {
  active: boolean;
  workspaceKey: string;
  agents: readonly FocusApprovalAgent[];
  following: string | null;
}

export const FocusApprovals: React.FC<FocusApprovalsProps> = (props) => {
  if (!props.active) return null;
  return <ApprovalTray key={props.workspaceKey} {...props} />;
};

const ApprovalTray: React.FC<FocusApprovalsProps> = ({ agents, following }) => {
  const history = useNotificationStore(state => state.history);
  const sessions = useTerminalStore(state => state.sessions);
  const requests = useMemo(() => focusApprovals(agents, sessions, history), [agents, sessions, history]);
  const [selected, setSelected] = useState<string | null>(null);
  const [receipt, setReceipt] = useState('');
  const request = requests.find(item => item.key === selected) ?? requests[0];
  if (!request && !receipt) return null;
  return <section className="focus-approvals" aria-label="Agent approval requests">
    {receipt && <div className="focus-approvals-receipt" role="status">
      <span>{receipt}</span><button type="button" aria-label="Dismiss approval status" onClick={() => setReceipt('')}>×</button>
    </div>}
    {request && <>
      {requests.length > 1 && <div className="focus-approvals-queue" aria-label="Agents awaiting approval">
        <span>{requests.length} awaiting approval</span>
        {requests.map(item => <button type="button" key={item.key} aria-pressed={item.key === request.key}
          onClick={() => setSelected(item.key)}>{item.agent.label}</button>)}
      </div>}
      <ApprovalCard key={request.key} request={request} agents={agents} following={following}
        onSent={action => setReceipt(`${request.agent.label}: ${action === 'accept' ? 'approval' : 'denial'} sent.`)} />
    </>}
  </section>;
};

const ApprovalCard: React.FC<{
  request: FocusApproval;
  agents: readonly FocusApprovalAgent[];
  following: string | null;
  onSent: (action: 'accept' | 'decline') => void;
}> = ({ request, agents, following, onSent }) => {
  const { notification, agent } = request;
  const stillOwned = () => focusApprovals(agents, useTerminalStore.getState().sessions, useNotificationStore.getState().history)
    .some(item => item.key === request.key);
  return <div className="focus-approval-card">
    <div className="focus-approval-heading">
      <strong>{notification.prompt?.kind === 'permission' ? 'Approval requested' : 'Question'}</strong>
      <span className="focus-approval-agent" style={{ color: agent.accent }}>{agent.label}</span>
      {following === agent.sessionId && <span className="focus-approval-following">Following</span>}
    </div>
    <PromptAnswers notification={notification} guard={stillOwned} className="focus-approval-answers" onTyped={() => showPermissionTerminal(notification)}
      onSent={option => onSent(isNegativeOption(option) ? 'decline' : 'accept')} />
    <div className="focus-approval-actions">
      <button type="button" className="focus-approval-terminal" onClick={() => showPermissionTerminal(notification)}>Show terminal</button>
    </div>
  </div>;
};
