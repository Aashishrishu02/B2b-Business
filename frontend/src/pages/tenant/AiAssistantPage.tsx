import { useState } from 'react';
import { BotMessageSquare, CheckCircle2, Clock, Send } from 'lucide-react';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import { Textarea } from '../../components/ui/Input';
import { useAuth } from '../../contexts/auth-context';
import { useOrganizationOverview } from '../../hooks/useOrganizationOverview';
import { cn } from '../../lib/cn';
import { UsageMetricType } from '../../types/api';

type WorkflowTab = 'PENDING_APPROVAL' | 'PUBLISHED';

export function AiAssistantPage() {
  const { activeOrg } = useAuth();
  const { usage } = useOrganizationOverview(activeOrg?.organization.id ?? null);

  const [tab, setTab] = useState<WorkflowTab>('PENDING_APPROVAL');
  const [draftText, setDraftText] = useState('');

  const aiMetric = usage?.metrics.find(
    (m) => m.metricType === UsageMetricType.AI_RESPONSES_GENERATED,
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#17191E]">
            AI Reply Assistant
          </h1>
          <p className="mt-0.5 text-xs text-[#646973]">
            Review Gemini-generated reply drafts, edit messaging, and approve
            responses before publishing to Google.
          </p>
        </div>

        <Badge tone="info">
          AI responses this period: {aiMetric?.quantity ?? 0}
          {aiMetric?.limitValue !== null && aiMetric?.limitValue !== undefined
            ? ` / ${aiMetric.limitValue}`
            : ''}
        </Badge>
      </div>

      <Alert
        tone="warning"
        title="AI draft generation & publishing require backend Gemini + GBP endpoints"
      >
        Publishing replies to Google Business Profiles is intentionally disabled
        until the backend approval and publish endpoints are implemented.
      </Alert>

      {/* Workflow Stage Tabs */}
      <div className="inline-flex rounded-lg border border-[#E6E4DE] bg-white p-1">
        <button
          type="button"
          onClick={() => setTab('PENDING_APPROVAL')}
          className={cn(
            'inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
            tab === 'PENDING_APPROVAL'
              ? 'bg-[#16181D] text-white'
              : 'text-[#646973] hover:text-[#17191E]',
          )}
        >
          <Clock className="h-3.5 w-3.5" />
          Pending Approval (0)
        </button>
        <button
          type="button"
          onClick={() => setTab('PUBLISHED')}
          className={cn(
            'inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
            tab === 'PUBLISHED'
              ? 'bg-[#16181D] text-white'
              : 'text-[#646973] hover:text-[#17191E]',
          )}
        >
          <CheckCircle2 className="h-3.5 w-3.5" />
          Published Replies (0)
        </button>
      </div>

      <div className="grid gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader>
            <CardTitle>
              {tab === 'PENDING_APPROVAL'
                ? 'Drafts Pending Human Approval'
                : 'Published Owner Replies'}
            </CardTitle>
            <CardDescription>
              {tab === 'PENDING_APPROVAL'
                ? 'Drafts awaiting review or edit before sending to Google.'
                : 'Approved responses confirmed published to Google Business Profiles.'}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <EmptyState
              icon={BotMessageSquare}
              badge="Awaiting Gemini & Approval API"
              title={
                tab === 'PENDING_APPROVAL'
                  ? 'No drafts awaiting approval'
                  : 'No published replies yet'
              }
              description={
                tab === 'PENDING_APPROVAL'
                  ? 'AI reply drafts generated from synced customer reviews will appear here for human approval.'
                  : 'Replies published through the approval workflow or Auto-Pilot policy will appear in this audit view.'
              }
            />
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Draft Editor &amp; Approval Controls</CardTitle>
            <CardDescription>
              Edit draft copy before approving or publishing.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <Textarea
              id="ai-draft-editor"
              label="Reply draft"
              placeholder="Select a pending AI draft to edit its response text..."
              value={draftText}
              onChange={(e) => setDraftText(e.target.value)}
              disabled
            />

            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button variant="outline" size="sm" disabled>
                Approve Draft
              </Button>
              <Button
                size="sm"
                disabled
                title="Requires backend reply publish endpoint"
              >
                <Send className="h-3.5 w-3.5" />
                Publish to Google
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
