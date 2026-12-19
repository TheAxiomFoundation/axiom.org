import fc from 'fast-check'
import {
  DEFAULT_CONTROL,
  _resetControlCache,
  _resetMemoryStore,
  createMemoryStore,
  createSupabaseStore,
  getStore,
  readControl,
  safely,
  writeControl,
  projectRunPrompt,
  RUN_PROMPT_SELECT,
  type AspenStore,
} from './store'
import { AZ_SAVED_CHECK, productionShape } from '@/test/saved-rules-check'
import { rulesIfEligible, summarizeRun } from './results'
import type { PromptRow } from './types'

const P = '6f1c2d3e-4a5b-4c6d-8e9f-0a1b2c3d4e5f'
const Q = '7f1c2d3e-4a5b-4c6d-8e9f-0a1b2c3d4e5f'

describe('memory store', () => {
  it('keeps control, participants, prompts, events and pledges per run', async () => {
    const store = createMemoryStore()
    expect(await store.getControl()).toMatchObject({ runId: 'rehearsal', stage: 'welcome', live: true })
    expect(await store.setControl({ stage: 'try' })).toMatchObject({ stage: 'try', runId: 'rehearsal' })
    expect(await store.setControl({ runId: 'phoenix' })).toMatchObject({ stage: 'try', runId: 'phoenix' })

    await store.upsertParticipant({ id: P, run_id: 'phoenix', perspective: 'resident' })
    await store.upsertParticipant({ id: P, run_id: 'phoenix', state: 'Arizona', perspective: undefined })
    await store.insertPrompt({ id: Q, run_id: 'phoenix', participant_id: P, conversation_id: Q, turn: 0, prompt: 'Hi' })
    expect(await store.updatePrompt(Q, P, { verdict: 'wrong' })).toBe(true)
    expect(await store.updatePrompt(Q, Q, { verdict: 'right' })).toBe(false)
    expect(await store.updatePrompt(P, P, { verdict: 'right' })).toBe(false)
    await store.insertEvent({ run_id: 'phoenix', kind: 'discussion', payload: { note: 'x' } })
    await store.insertEvent({ run_id: 'phoenix', kind: 'stage_view', payload: {} })
    await store.insertEvent({ run_id: 'other', kind: 'breakout', payload: {} })
    await store.insertPledge({
      run_id: 'phoenix',
      email: 'a@b.org',
      name: 'Secret',
      state: 'Arizona',
      accurate_ai: true,
      state_systems: false,
      show_state: true,
    })
    await store.insertPledge({ run_id: 'phoenix', email: 'c@d.org', accurate_ai: false, state_systems: true, show_state: false })

    const run = await store.loadRun('phoenix')
    expect(run.participants).toEqual([
      expect.objectContaining({ id: P, perspective: 'resident', state: 'Arizona' }),
    ])
    expect(run.prompts[0]).toMatchObject({ verdict: 'wrong' })
    expect(run.events.map((e) => e.kind)).toEqual(['discussion'])
    expect(run.pledges[0]).not.toHaveProperty('email')
    expect(run.pledges[0]).not.toHaveProperty('name')
    expect(run.pledges[1].state).toBeNull()
  })

  it('applies a stamped rating only over an older one, so a slow save that lands late changes nothing', async () => {
    const store = createMemoryStore()
    await store.insertPrompt({ id: Q, run_id: 'r', participant_id: P, conversation_id: Q, turn: 0, prompt: 'Hi' })
    const at = (s: number) => new Date(Date.UTC(2026, 9, 26, 18, 0, s)).toISOString()
    const verdict = async () => (await store.loadRun('r')).prompts[0].verdict
    // The first rating has nothing to beat; a later one replaces it.
    expect(await store.updatePrompt(Q, P, { rated_at: at(1), verdict: 'right' }, at(1))).toBe(true)
    expect(await store.updatePrompt(Q, P, { rated_at: at(3), verdict: 'wrong' }, at(3))).toBe(true)
    // The tap between them, landing last, and a repeat of the same stamp, don't.
    expect(await store.updatePrompt(Q, P, { rated_at: at(2), verdict: 'unsure' }, at(2))).toBe(false)
    expect(await store.updatePrompt(Q, P, { rated_at: at(3), verdict: 'unsure' }, at(3))).toBe(false)
    expect(await verdict()).toBe('wrong')
    // Another participant's stamp never reaches the row.
    expect(await store.updatePrompt(Q, Q, { rated_at: at(9), verdict: 'unsure' }, at(9))).toBe(false)
    // Unstamped (a page from before stamps, or the rules check's verdict), it applies as it always did.
    expect(await store.updatePrompt(Q, P, { post_check_verdict: 'wrong' })).toBe(true)
    expect(await verdict()).toBe('wrong')
  })
})

function fakeFetch(handler: (url: string, init: RequestInit) => { status?: number; body?: unknown }) {
  const calls: { url: string; init: RequestInit }[] = []
  const fn = vi.fn(async (url: string | URL | Request, init: RequestInit = {}) => {
    calls.push({ url: String(url), init })
    const { status = 200, body } = handler(String(url), init)
    const text = body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body)
    return new Response(status === 204 ? null : text, { status })
  })
  return { fn: fn as unknown as typeof fetch, calls }
}

describe('supabase store', () => {
  const config = { url: 'https://db.example', key: 'service' }

  it('sends project key headers on reads and writes', async () => {
    for (const key of ['header.payload.sig', 'sb_secret_test']) {
      const { fn, calls } = fakeFetch(() => ({ body: [] }))
      const store = createSupabaseStore({ ...config, key }, fn)
      await store.getControl()
      await store.setControl({ stage: 'welcome' })
      const headers = {
        apikey: key,
        ...(key === 'header.payload.sig' && { Authorization: `Bearer ${key}` }),
        'Content-Type': 'application/json',
      }
      expect(calls.map(({ init }) => init.headers)).toEqual([headers, { ...headers, Prefer: 'return=representation' }])
    }
  })

  it('redacts an echoed project key before shortening an error', async () => {
    for (const key of ['header.payload.sig', 'sb_secret_test']) {
      const { fn } = fakeFetch(() => ({ status: 403, body: 'x'.repeat(190) + key }))
      await expect(createSupabaseStore({ ...config, key }, fn).getControl()).rejects.toThrow(/\[redacted\]$/)
    }
  })

  it('reads and writes the control row', async () => {
    const { fn, calls } = fakeFetch((url, init) =>
      init.method === 'PATCH'
        ? { body: [{ run_id: 'phoenix', stage: 'reveal', updated_at: 't' }] }
        : { body: [{ run_id: 'rehearsal', stage: 'welcome', updated_at: null }] },
    )
    const store = createSupabaseStore(config, fn)
    expect(await store.getControl()).toEqual({ runId: 'rehearsal', stage: 'welcome', updatedAt: null, live: true })
    expect(await store.setControl({ runId: 'phoenix', stage: 'reveal' })).toMatchObject({ stage: 'reveal' })
    expect(calls[0].url).toBe('https://db.example/rest/v1/aspen_control?id=eq.live&select=run_id,stage,updated_at')
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer service')
    const patch = JSON.parse(String(calls[1].init.body))
    expect(patch).toMatchObject({ run_id: 'phoenix', stage: 'reveal' })
    expect(patch.updated_at).toBeTruthy()
  })

  it('falls back to the default control when the row is missing', async () => {
    const { fn } = fakeFetch(() => ({ body: [] }))
    expect(await createSupabaseStore(config, fn).getControl()).toEqual(DEFAULT_CONTROL)
  })

  it('upserts participants and inserts rows', async () => {
    const { fn, calls } = fakeFetch(() => ({ status: 201, body: '' }))
    const store = createSupabaseStore(config, fn)
    await store.upsertParticipant({ id: P, run_id: 'r' })
    await store.insertPrompt({ id: Q, run_id: 'r', participant_id: P, conversation_id: Q, turn: 0, prompt: 'x' })
    await store.insertEvent({ run_id: 'r', kind: 'chip', payload: {} })
    await store.insertPledge({ run_id: 'r', email: 'a@b.org', accurate_ai: true, state_systems: false, show_state: true })
    expect(calls.map((c) => c.url.replace(config.url, ''))).toEqual([
      '/rest/v1/aspen_participants?on_conflict=id',
      '/rest/v1/aspen_prompts',
      '/rest/v1/aspen_events',
      '/rest/v1/aspen_pledges',
    ])
    expect((calls[0].init.headers as Record<string, string>).Prefer).toMatch(/merge-duplicates/)
    expect(JSON.parse(String(calls[0].init.body)).last_seen_at).toBeTruthy()
  })

  it('patches only the participant’s own prompt', async () => {
    const { fn, calls } = fakeFetch(() => ({ body: [{ id: Q }] }))
    const store = createSupabaseStore(config, fn)
    expect(await store.updatePrompt(Q, P, { verdict: 'right' })).toBe(true)
    expect(calls[0].url).toContain(`id=eq.${Q}&participant_id=eq.${P}`)
    expect(calls[0].url).not.toContain('or=')
    const empty = createSupabaseStore(config, fakeFetch(() => ({ body: [] })).fn)
    expect(await empty.updatePrompt(Q, P, {})).toBe(false)
  })

  it('puts the stamp check in the same update, with the time quoted as or=() needs', async () => {
    const { fn, calls } = fakeFetch(() => ({ body: [] }))
    const at = '2026-10-26T18:00:01.234Z'
    // No row matched: missing, someone else's, or already rated later.
    expect(await createSupabaseStore(config, fn).updatePrompt(Q, P, { rated_at: at, verdict: 'right' }, at)).toBe(false)
    expect(calls).toHaveLength(1)
    expect(calls[0].init.method).toBe('PATCH')
    const query = new URL(calls[0].url).searchParams
    expect(query.get('or')).toBe(`(rated_at.is.null,rated_at.lt."${at}")`)
    expect(query.get('id')).toBe(`eq.${Q}`)
    expect(query.get('participant_id')).toBe(`eq.${P}`)
  })

  it('loads a run without emails or names', async () => {
    const { fn, calls } = fakeFetch(() => ({ body: [] }))
    const run = await createSupabaseStore(config, fn).loadRun('phoenix')
    expect(run).toEqual({ participants: [], prompts: [], events: [], pledges: [] })
    const pledgeQuery = calls.find((c) => c.url.includes('aspen_pledges'))!.url
    expect(pledgeQuery).toContain('select=state,accurate_ai,state_systems,show_state,created_at')
    expect(pledgeQuery).not.toContain('email')
    const eventQuery = calls.find((c) => c.url.includes('aspen_events'))!.url
    expect(eventQuery).toContain('kind=in.(discussion,breakout,survey,vote)')
    // The participant id lets the summary keep each person's latest answer; it never leaves the server.
    expect(eventQuery).toContain('select=run_id,participant_id,kind,stage,payload,created_at')
    // Ties in time fall back to insert order, so each person's latest answer reads the same every time.
    expect(eventQuery).toContain('order=created_at.asc,id.asc')
  })

  it('raises on HTTP errors and tolerates 204', async () => {
    const failing = createSupabaseStore(config, fakeFetch(() => ({ status: 404, body: 'missing' })).fn)
    await expect(failing.getControl()).rejects.toThrow(/404 missing/)
    const noContent = createSupabaseStore(config, fakeFetch(() => ({ status: 204 })).fn)
    await expect(noContent.insertEvent({ run_id: 'r', kind: 'chip', payload: {} })).resolves.toBeUndefined()
  })
})

/**
 * What PostgREST returns for a select list, written apart from the store's
 * own projection: plain columns, and `alias:column->key->>key` JSON paths
 * (`->` keeps JSON, `->>` gives text, a digit indexes an array).
 */
function postgrestSelect(row: Record<string, unknown>, select: string): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const item of select.split(',')) {
    const match = item.match(/^(?:(\w+):)?(\w+)((?:->>?\w+)*)$/)
    if (!match) throw new Error(`PGRST100: failed to parse select item ${item}`)
    const [, alias, column, path] = match
    const steps = [...path.matchAll(/(->>?)(\w+)/g)]
    let value: unknown = row[column] ?? null
    let text = false
    for (const [, arrow, key] of steps) {
      if (value === null || typeof value !== 'object') {
        value = null
        break
      }
      value = Array.isArray(value) ? (/^\d+$/.test(key) ? value[Number(key)] : undefined) : (value as Record<string, unknown>)[key]
      value = value ?? null
      text = arrow === '->>'
    }
    if (text && value !== null && typeof value !== 'string') value = JSON.stringify(value)
    out[alias ?? (steps.length ? steps[steps.length - 1][2] : column)] = value
  }
  return out
}

describe('both stores load a run the same way', () => {
  const az = AZ_SAVED_CHECK
  const ny = [{ ...az[0], program: 'us-ny-snap', displayName: 'New York SNAP', disclosures: [], eligibilityTested: true }]
  // Saved before checks carried a verdict, as every row in production was: its program decides.
  const older = az.map(productionShape)
  const prompt = (n: number, extra: Partial<PromptRow>): PromptRow => ({
    id: `00000000-0000-4000-8000-00000000000${n}`,
    run_id: 'phoenix',
    participant_id: P,
    conversation_id: Q,
    turn: 0,
    created_at: `2026-10-26T18:0${n}:00.000Z`,
    prompt: `Question ${n}`,
    answer: 'You would get $0.',
    verdict: 'wrong',
    resident_action: 'not-apply',
    rules_answer: 'Long prose the results never read.',
    ...extra,
  })
  const ROWS: PromptRow[] = [
    prompt(1, { household_id: 'az-savings', rules_program: 'Arizona SNAP', rules_amount: 24, rules_outputs: az }),
    prompt(2, { household_id: 'ny-parent', rules_program: 'New York SNAP', rules_amount: 300, rules_outputs: ny }),
    prompt(3, { household_id: 'az-savings', rules_program: 'Arizona SNAP', rules_amount: 24, rules_outputs: older }),
    prompt(4, { rules_outputs: null }),
    prompt(5, { verdict: 'right', resident_action: 'apply' }),
  ]

  async function loadBoth() {
    const memory = createMemoryStore()
    for (const row of ROWS) await memory.insertPrompt(row)
    const { fn, calls } = fakeFetch((url) => {
      const parsed = new URL(url)
      if (!parsed.pathname.endsWith('/aspen_prompts')) return { body: [] }
      return { body: ROWS.map((row) => postgrestSelect(row as unknown as Record<string, unknown>, parsed.searchParams.get('select')!)) }
    })
    const supabase = createSupabaseStore({ url: 'https://db.example', key: 'service' }, fn)
    return { memory: await memory.loadRun('phoenix'), supabase: await supabase.loadRun('phoenix'), calls }
  }

  it('selects the rules check by JSON path, not the whole saved computation', async () => {
    const { calls } = await loadBoth()
    const select = new URL(calls.find((c) => c.url.includes('aspen_prompts'))!.url).searchParams.get('select')!
    expect(select).toBe(RUN_PROMPT_SELECT)
    expect(select.split(',')).toEqual(
      expect.arrayContaining([
        'rules_program_id:rules_outputs->0->>program',
        'rules_eligibility_tested:rules_outputs->0->eligibilityTested',
      ]),
    )
    expect(select.split(',')).not.toContain('rules_outputs')
    expect(select.split(',')).not.toContain('rules_answer')
  })

  it('returns the same prompts and the same room summary from memory and from Supabase', async () => {
    const { memory, supabase } = await loadBoth()
    expect(memory.prompts).toEqual(supabase.prompts)
    expect(memory.prompts[0]).toMatchObject({ rules_program_id: 'us-az-snap', rules_eligibility_tested: false })
    expect(memory.prompts[2]).toMatchObject({ rules_program_id: 'us-az-snap', rules_eligibility_tested: null })
    expect(memory.prompts[3]).toMatchObject({ rules_program_id: null, rules_eligibility_tested: null })
    expect(memory.prompts[0]).not.toHaveProperty('rules_outputs')
    const room = (run: typeof memory) => summarizeRun({ ...run, participants: [], events: [], pledges: [] })
    expect(room(memory)).toEqual(room(supabase))
    // The bug this guards: in production an Arizona $24 counted as a household that qualifies.
    expect(room(supabase).viability).toMatchObject({ wouldNotApply: 4, wouldNotApplyEligible: 1, wouldNotApplyIfEligible: 2 })
    expect(supabase.prompts.filter(rulesIfEligible).map((p) => p.prompt)).toEqual(['Question 1', 'Question 3'])
  })

  it('selects every field the room summary reads', () => {
    // The summary of a run as the select returns it equals the summary of the whole rows, so dropping
    // a column the results still read (or a saved check's JSON path) fails here, not quietly in production.
    const nullable = <T>(arb: fc.Arbitrary<T>) => fc.option(arb, { nil: null, freq: 2 })
    const computation = fc.record(
      {
        program: fc.constantFrom<unknown>('us-az-snap', 'us-ny-snap', 7, null),
        displayName: fc.constantFrom('Arizona SNAP', 'New York SNAP'),
        eligibilityTested: fc.constantFrom<unknown>(true, false, null, 'false'),
      },
      { requiredKeys: [] },
    )
    const fields = {
      id: fc.uuid(),
      run_id: fc.constant('phoenix'),
      participant_id: fc.constantFrom(P, Q),
      conversation_id: fc.constantFrom('c1', 'c2'),
      turn: fc.integer({ min: 0, max: 1 }),
      created_at: fc.constantFrom('2026-10-16T19:00:00.000Z', '2026-10-16T19:01:00.000Z'),
      prompt: fc.constantFrom('q1', 'q2'),
      perspective: nullable(fc.constantFrom('resident', 'caseworker', 'stranger')),
      household_id: nullable(fc.constantFrom('ct-couple', 'az-retiree', 'gone')),
      twists: nullable(fc.array(fc.constantFrom('gig', 'savings'), { maxLength: 2 })),
      answer: nullable(fc.constantFrom('$0', 'You may get $24.')),
      verdict: nullable(fc.constantFrom('right', 'wrong', 'unsure')),
      would_act: nullable(fc.constantFrom('yes', 'maybe', 'no')),
      resident_action: nullable(fc.constantFrom('apply', 'not-apply', 'call', 'unsure')),
      went_well: nullable(fc.array(fc.constantFrom('Plain and clear', 'Gave a number'), { maxLength: 2 })),
      went_wrong: nullable(fc.array(fc.constantFrom('Wrong amount', 'Missed a program'), { maxLength: 2 })),
      rating_note: nullable(fc.constantFrom('Check the asset test')),
      rules_program: nullable(fc.constantFrom('Arizona SNAP', 'New York SNAP')),
      rules_period: nullable(fc.constant('2026-10')),
      rules_amount: nullable(fc.constantFrom(0, 24, 300)),
      rules_outputs: nullable(fc.array(computation, { maxLength: 2 })),
      rules_answer: nullable(fc.constant('Long prose the results never read.')),
      post_check_verdict: nullable(fc.constantFrom('match', 'close', 'wrong')),
    }
    const keys = ['id', 'run_id', 'participant_id', 'conversation_id', 'turn', 'prompt'] as const
    const row = fc.record(fields, { requiredKeys: [...keys] })
    // A rated answer the resident wouldn't apply on, with an amount and a saved check: the only rows
    // whose eligibility reading moves a count, and too rare among the rows above to rely on.
    const notApplyChecked = fc.record(
      {
        ...fields,
        verdict: fc.constantFrom('right', 'wrong', 'unsure'),
        resident_action: fc.constant('not-apply'),
        rules_amount: fc.constantFrom(24, 300),
        rules_outputs: fc.array(computation, { minLength: 1, maxLength: 2 }),
      },
      { requiredKeys: [...keys, 'verdict', 'resident_action', 'rules_amount', 'rules_outputs'] },
    )
    const room = (prompts: PromptRow[]) => summarizeRun({ participants: [], prompts, events: [], pledges: [] })
    fc.assert(
      fc.property(fc.array(fc.oneof(row, notApplyChecked), { maxLength: 8 }), (rows) => {
        const prompts = rows as PromptRow[]
        expect(room(prompts.map(projectRunPrompt))).toEqual(room(prompts))
      }),
      { numRuns: 300 },
    )
  })
})

describe('store selection and control cache', () => {
  beforeEach(() => {
    _resetMemoryStore()
    _resetControlCache()
  })
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('picks memory, supabase, or nothing from the environment', () => {
    vi.stubEnv('ASPEN_STORE', 'memory')
    const memory = getStore()
    expect(memory?.kind).toBe('memory')
    expect(getStore()).toBe(memory)
    vi.stubEnv('ASPEN_STORE', '')
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://db.example/')
    vi.stubEnv('AXIOM_OPS_SUPABASE_SERVICE_KEY', 'service')
    expect(getStore()?.kind).toBe('supabase')
    vi.stubEnv('AXIOM_OPS_SUPABASE_SERVICE_KEY', '')
    expect(getStore()).toBeNull()
  })

  it('caches the control row briefly and falls back on errors', async () => {
    expect(await readControl(null)).toEqual(DEFAULT_CONTROL)
    const store = createMemoryStore()
    const spy = vi.spyOn(store, 'getControl')
    await readControl(store)
    await readControl(store)
    expect(spy).toHaveBeenCalledTimes(1)
    await readControl(store, true)
    expect(spy).toHaveBeenCalledTimes(2)
    expect(await writeControl(store, { stage: 'scale' })).toMatchObject({ stage: 'scale' })
    expect(await readControl(store)).toMatchObject({ stage: 'scale' })

    const broken = { getControl: () => Promise.reject(new Error('down')) } as unknown as AspenStore
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(await readControl(broken, true)).toEqual(DEFAULT_CONTROL)
  })

  it('runs writes safely', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(await safely('ok', async () => 3)).toBe(3)
    expect(await safely('fail', async () => Promise.reject(new Error('x')))).toBeNull()
  })
})
