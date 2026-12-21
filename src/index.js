import Resolver from '@forge/resolver';
import api, { route } from '@forge/api';

const resolver = new Resolver();

/**
 * Helper: Build a clean Atlassian Document Format (ADF) comment body
 */
function buildAdfComment(text) {
  return {
    body: {
      type: 'doc',
      version: 1,
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text }],
        },
      ],
    },
  };
}

/**
 * Resolver 1: Fetch the Blast Radius Graph (Teamwork Graph + Jira Fallback)
 */
resolver.define('getBlastRadiusGraph', async ({ context }) => {
  const issueKey = context?.extension?.issue?.key;
  if (!issueKey) {
    throw new Error('Could not determine Jira issue key from context.');
  }

  // 1. Fetch primary Jira issue details
  const issueRes = await api.asApp().requestJira(
    route`/rest/api/3/issue/${issueKey}?fields=summary,status,assignee,issuelinks,priority,labels`
  );

  if (!issueRes.ok) {
    throw new Error(`Failed to fetch Jira issue ${issueKey}: ${issueRes.status}`);
  }

  const issueData = await issueRes.json();
  const summary = issueData.fields?.summary || 'Untitled Issue';
  const assignee = issueData.fields?.assignee;
  const issueLinks = issueData.fields?.issuelinks || [];

  const nodes = [
    {
      id: issueKey,
      data: { label: `${issueKey}: ${summary}` },
      position: { x: 20, y: 100 },
      style: {
        background: '#DEEBFF',
        border: '2px solid #0052CC',
        borderRadius: '6px',
        padding: '8px',
        fontWeight: 'bold',
      },
    },
  ];

  const edges = [];
  let bottleneckLabel = 'Unassigned / Upstream Dependency';
  let sourceMode = 'teamwork-graph';

  // 2. Attempt Teamwork Graph context lookup (falls back cleanly to Jira links)
  try {
    // Replace this block with your live Teamwork Graph API query once provisioned on your site.
    // Example: const twgRes = await api.asApp().requestGraph(query, variables);
    const hasLiveTwgData = false;

    if (!hasLiveTwgData) {
      throw new Error('TWG preview data not populated; switching to Jira fallback.');
    }
  } catch (err) {
    sourceMode = 'jira-fallback';

    if (issueLinks.length > 0) {
      // Build real graph nodes from linked Jira issues
      issueLinks.slice(0, 4).forEach((link, idx) => {
        const linked = link.inwardIssue || link.outwardIssue;
        if (!linked) return;

        const isBlocker =
          link.type?.name?.toLowerCase().includes('block') ||
          link.inwardIssue != null;

        const linkedKey = linked.key;
        const linkedSummary = linked.fields?.summary || 'Linked Task';

        if (isBlocker) {
          bottleneckLabel = `${linkedKey} (${linked.fields?.status?.name || 'Open'})`;
        }

        nodes.push({
          id: linkedKey,
          data: { label: `${linkedKey}: ${linkedSummary}` },
          position: { x: 300, y: idx * 95 },
          style: isBlocker
            ? {
                background: '#FFEBE6',
                border: '2px solid #DE350B',
                borderRadius: '6px',
                padding: '8px',
                fontWeight: 'bold',
              }
            : {
                background: '#F4F5F7',
                border: '1px solid #C1C7D0',
                borderRadius: '6px',
                padding: '8px',
              },
        });

        edges.push({
          id: `e-${issueKey}-${linkedKey}`,
          source: issueKey,
          target: linkedKey,
          label: link.type?.inward || link.type?.outward || 'relates to',
          animated: isBlocker,
        });
      });
    } else {
      // Demo-safe fallback when a ticket has no links yet
      bottleneckLabel = 'Quality Compliance Team';
      nodes.push(
        {
          id: 'sop-doc',
          data: { label: 'Confluence SOP: Compliance Gate 4.2' },
          position: { x: 300, y: 20 },
          style: {
            background: '#E3FCEF',
            border: '1px solid #006644',
            borderRadius: '6px',
            padding: '8px',
          },
        },
        {
          id: 'bottleneck-team',
          data: { label: 'Bottleneck: Quality Compliance Team' },
          position: { x: 300, y: 150 },
          style: {
            background: '#FFEBE6',
            border: '2px solid #DE350B',
            borderRadius: '6px',
            padding: '8px',
            fontWeight: 'bold',
          },
        }
      );

      edges.push(
        {
          id: `e-${issueKey}-sop`,
          source: issueKey,
          target: 'sop-doc',
          label: 'governed by',
        },
        {
          id: `e-${issueKey}-team`,
          source: issueKey,
          target: 'bottleneck-team',
          label: 'blocked by',
          animated: true,
        }
      );
    }
  }

  // 3. Build 3 concrete, executable fix options
  const fixOptions = [
    {
      id: 'opt-comment',
      actionType: 'comment',
      title: 'Flag Bottleneck & Notify Owner',
      rationale: `Posts a structured alert citing ${bottleneckLabel} so the blocking team has immediate context.`,
      payload: `Blocker Graph Alert: ${issueKey} is stalled by ${bottleneckLabel}. Requesting immediate review and sign-off.`,
    },
    {
      id: 'opt-reassign',
      actionType: 'reassign',
      title: 'Reassign to Current Accountable Lead',
      rationale: 'Eliminates handoff ambiguity by confirming single-owner accountability on this ticket.',
      payload: assignee?.accountId || '',
    },
    {
      id: 'opt-escalate',
      actionType: 'escalate',
      title: 'Escalate & Tag as Blocker',
      rationale: 'Adds the "escalated-blocker" label and logs an audit trail for leadership dashboards.',
      payload: `Escalation Logged: ${issueKey} marked as high-risk due to dependency on ${bottleneckLabel}.`,
    },
  ];

  return {
    issueKey,
    sourceMode,
    nodes,
    edges,
    fixOptions,
  };
});

/**
 * Shared Execution Engine: Invoked by both Rovo Agent (`fix-handler`) and Custom UI
 */
export async function executeFix({ payload, context }) {
  const issueKey = payload?.issueKey || context?.extension?.issue?.key;
  const actionType = payload?.actionType;
  const details = payload?.details || payload?.payload || '';

  if (!issueKey || !actionType) {
    return {
      success: false,
      message: 'Missing required issueKey or actionType.',
    };
  }

  try {
    if (actionType === 'comment') {
      const res = await api.asApp().requestJira(
        route`/rest/api/3/issue/${issueKey}/comment`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(buildAdfComment(details)),
        }
      );
      if (!res.ok) throw new Error(`Comment failed (${res.status})`);
      return { success: true, message: `Comment posted on ${issueKey}.` };
    }

    if (actionType === 'reassign') {
      if (!details) {
        return {
          success: false,
          message: `No valid assignee accountId found for ${issueKey}.`,
        };
      }
      const res = await api.asApp().requestJira(
        route`/rest/api/3/issue/${issueKey}/assignee`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ accountId: details }),
        }
      );
      if (!res.ok) throw new Error(`Reassign failed (${res.status})`);
      return { success: true, message: `Assignee updated on ${issueKey}.` };
    }

    if (actionType === 'escalate') {
      // 1. Add escalation comment
      await api.asApp().requestJira(
        route`/rest/api/3/issue/${issueKey}/comment`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(buildAdfComment(details)),
        }
      );

      // 2. Add "escalated-blocker" label
      const labelRes = await api.asApp().requestJira(
        route`/rest/api/3/issue/${issueKey}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            update: {
              labels: [{ add: 'escalated-blocker' }],
            },
          }),
        }
      );
      if (!labelRes.ok) throw new Error(`Label update failed (${labelRes.status})`);
      return {
        success: true,
        message: `Escalated ${issueKey} and added label "escalated-blocker".`,
      };
    }

    return { success: false, message: `Unsupported actionType: ${actionType}` };
  } catch (error) {
    console.error('executeFix error:', error);
    return { success: false, message: `Action failed: ${error.message}` };
  }
}

/**
 * Resolver 2: Bridge Custom UI button clicks to executeFix
 */
resolver.define('runFixFromUI', async ({ payload, context }) => {
  return executeFix({ payload, context });
});

export const handler = resolver.getDefinitions();