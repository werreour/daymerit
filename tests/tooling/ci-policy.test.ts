import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { describe, test } from 'vitest';

const object = z.record(z.string(), z.unknown());
const workflow = object.parse(parseYaml(await readFile('.github/workflows/quality.yml', 'utf8')));
const jobs = z.record(z.string(), object).parse(workflow.jobs);
const target = z
  .object({ steps: z.array(z.object({ with: z.object({ script: z.string() }) })) })
  .parse(jobs.target);
const script = target.steps[0]!.with.script;
const approvedSha = 'a'.repeat(40);
const mainSha = 'c'.repeat(40);

interface Context {
  ref: string;
  eventName: string;
  actor: string;
  sha: string;
  repo: { owner: string; repo: string };
  payload: { inputs?: { pull_request?: string; approved_sha?: string } };
}

interface PullRequest {
  state: string;
  base: { ref: string; repo: { full_name: string } };
  head: { sha: string };
}

async function runGate(overrides: Partial<Context> = {}, change: Partial<PullRequest> = {}) {
  const context: Context = {
    ref: 'refs/heads/main',
    eventName: 'workflow_dispatch',
    actor: 'werreour',
    sha: mainSha,
    repo: { owner: 'werreour', repo: 'daymerit' },
    payload: { inputs: { pull_request: '7', approved_sha: approvedSha } },
    ...overrides,
  };
  const pr: PullRequest = {
    state: 'open',
    base: { ref: 'main', repo: { full_name: 'werreour/daymerit' } },
    head: { sha: approvedSha },
    ...change,
  };
  const outputs = new Map<string, string>();
  const requests: number[] = [];
  const github = {
    rest: {
      pulls: {
        get: async (input: { pull_number: number }) => {
          requests.push(input.pull_number);
          return { data: pr };
        },
      },
    },
  };
  const core = {
    setOutput(name: string, value: string) {
      outputs.set(name, value);
    },
    summary: { addRaw: () => ({ write: async () => {} }) },
  };
  // The actual workflow gate runs against metadata-only mocks, never a live GitHub token.
  const compiled: unknown = runInNewContext(`(async (github, context, core) => { ${script} })`, {
    process: { env: { PR_CI_APPROVER: 'werreour' } },
  });
  const execute = compiled as (
    api: typeof github,
    context: Context,
    output: typeof core,
  ) => Promise<void>;
  await execute(github, context, core);
  return { outputs, requests };
}

describe('trusted CI approval gate', () => {
  test('main pushes test their own SHA without reading PR metadata', async () => {
    const result = await runGate({ eventName: 'push', actor: 'another-maintainer' });
    assert.equal(result.outputs.get('sha'), mainSha);
    assert.deepEqual(result.requests, []);
  });

  test('owner approval selects exactly the reviewed current PR commit', async () => {
    const result = await runGate();
    assert.equal(result.outputs.get('sha'), approvedSha);
    assert.equal(result.outputs.get('pull_request'), '7');
    assert.deepEqual(result.requests, [7]);
  });

  test('owner can recheck main without selecting PR code', async () => {
    const result = await runGate({ payload: { inputs: {} } });
    assert.equal(result.outputs.get('sha'), mainSha);
  });

  test.each([
    { actor: 'someone-else' },
    { ref: 'refs/heads/changed-workflow' },
    { payload: { inputs: { pull_request: '7' } } },
    { payload: { inputs: { pull_request: '7;printenv', approved_sha: approvedSha } } },
    { payload: { inputs: { pull_request: '7', approved_sha: `${approvedSha};printenv` } } },
  ])('rejects unauthorized or malformed dispatch %j', async (context) => {
    await assert.rejects(runGate(context));
  });

  test.each([
    { head: { sha: 'b'.repeat(40) } },
    { state: 'closed' },
    { base: { ref: 'other', repo: { full_name: 'werreour/daymerit' } } },
    { base: { ref: 'main', repo: { full_name: 'another/repository' } } },
  ])('rejects changed or unrelated PR metadata %j', async (pr) => {
    await assert.rejects(runGate({}, pr));
  });
});

test('PR execution stays separate from publication privileges', () => {
  const events = object.parse(workflow.on);
  assert.deepEqual(Object.keys(events).sort(), ['push', 'workflow_dispatch']);
  assert.deepEqual(events.push, { branches: ['main'] });
  for (const name of ['quality', 'documentation']) {
    const job = jobs[name]!;
    assert.deepEqual(job.permissions, { contents: 'read' });
    const steps = z.array(object).parse(job.steps);
    const checkout = steps.find(
      (step) => typeof step.uses === 'string' && step.uses.startsWith('actions/checkout@'),
    )!;
    assert.match(String(object.parse(checkout.with).ref), /refs\/pull/);
    assert.match(String(object.parse(checkout.with).ref), /needs.target.outputs.sha/);
    const verification = steps.find((step) => step.name === 'Verify the approved checkout')!;
    assert.equal(object.parse(verification.env).APPROVED_SHA, '${{ needs.target.outputs.sha }}');
    assert.equal(verification.run, 'test "$(git rev-parse HEAD)" = "$APPROVED_SHA"');
    assert.equal(object.parse(checkout.with)['persist-credentials'], false);
    assert.equal(JSON.stringify(steps).includes('secrets.'), false);
    assert.equal(JSON.stringify(steps).includes('"cache"'), false);
  }
  assert.deepEqual(jobs['publish-docs']!.permissions, { pages: 'write', 'id-token': 'write' });
  assert.equal(
    jobs['publish-docs']!.if,
    "github.event_name == 'push' && github.ref == 'refs/heads/main'",
  );
  assert.deepEqual(jobs['publish-docs']!.needs, ['quality', 'documentation']);
  const deploySteps = z.array(object).parse(jobs['publish-docs']!.steps);
  assert.equal(
    deploySteps.some((step) => 'run' in step || String(step.uses).startsWith('actions/checkout@')),
    false,
  );
});
