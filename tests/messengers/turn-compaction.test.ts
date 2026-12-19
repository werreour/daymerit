import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import type { ModelItem } from '../../src/server/use-cases/bot/ai-types.js';
import {
  buildSummarizeInput,
  compactTurnState,
} from '../../src/server/use-cases/bot/state-budget.js';
describe('R4: compactTurnState idempotency across multi-round compaction', () => {
  test('compacting turn state twice across 3 rounds preserves ruleCount: 12 in turn state and summarize projection', () => {
    const twelveRules = Array.from({ length: 12 }, (_, index) => ({
      id: `rule-${index}`,
      title: `Rule ${index}`,
      unit: 'session',
      criteria: `Criteria ${index} ${'c'.repeat(120)}`,
      points: 2,
    }));
    const round1: ModelItem[] = [
      { role: 'user', content: 'Review guide and find events' },
      { type: 'function_call', call_id: 'rb-1', name: 'read_rubric', arguments: '{}' },
      {
        type: 'function_call_output',
        call_id: 'rb-1',
        output: JSON.stringify({ version: 3, notes: 'n'.repeat(2500), rules: twelveRules }),
      },
      { type: 'function_call', call_id: 'fe-2', name: 'find_events', arguments: '{}' },
      {
        type: 'function_call_output',
        call_id: 'fe-2',
        output: JSON.stringify({
          events: [
            {
              id: 'ev-2',
              date: '2026-12-08',
              time: '10:00',
              title: 'Event 2',
              points: 2,
              version: 1,
              context: 'x'.repeat(2500),
              description: 'y'.repeat(500),
            },
          ],
          limit: 20,
          nextCursor: null,
          snapshot: 1,
          partial: false,
          scanned: 1,
          searchedRange: { from: '2026-12-01', to: '2026-12-09' },
        }),
      },
    ];

    const afterPass1 = compactTurnState(round1, { targetBytes: 2000, maxBytes: 20_000 });
    const rbPass1 = afterPass1.find(
      (item) => item.type === 'function_call_output' && item.call_id === 'rb-1',
    );
    const decodedPass1 = JSON.parse(rbPass1?.output ?? '{}') as {
      version?: number;
      ruleCount?: number;
      compacted?: boolean;
    };
    assert.deepEqual(decodedPass1, { version: 3, ruleCount: 12, compacted: true });

    // Round 3 pushes another bulky output so compactTurnState runs a second time over rb-1.
    const round3: ModelItem[] = [
      ...afterPass1,
      { type: 'function_call', call_id: 'fe-3', name: 'find_events', arguments: '{}' },
      {
        type: 'function_call_output',
        call_id: 'fe-3',
        output: JSON.stringify({
          events: [
            {
              id: 'ev-3',
              date: '2026-12-09',
              time: '11:00',
              title: 'Event 3',
              points: 3,
              version: 1,
              context: 'z'.repeat(2500),
              description: '',
            },
          ],
          limit: 20,
          nextCursor: null,
          snapshot: 1,
          partial: false,
          scanned: 1,
          searchedRange: { from: '2026-12-01', to: '2026-12-09' },
        }),
      },
    ];

    const afterPass2 = compactTurnState(round3, { targetBytes: 2000, maxBytes: 20_000 });
    const rbPass2 = afterPass2.find(
      (item) => item.type === 'function_call_output' && item.call_id === 'rb-1',
    );
    const decodedPass2 = JSON.parse(rbPass2?.output ?? '{}') as {
      version?: number;
      ruleCount?: number;
      compacted?: boolean;
    };
    assert.deepEqual(decodedPass2, { version: 3, ruleCount: 12, compacted: true });

    const summaryPayload = JSON.parse(
      buildSummarizeInput('Prior thread memory.', afterPass2, 'Finished review.'),
    ) as {
      current: { name?: string; version?: number; ruleCount?: number; ruleIds?: unknown }[];
    };
    const rubricSummary = summaryPayload.current.find((entry) => entry.name === 'read_rubric');
    assert.equal(rubricSummary?.version, 3);
    assert.equal(rubricSummary?.ruleCount, 12);
    assert.equal('ruleIds' in (rubricSummary ?? {}), false);
  });
});
