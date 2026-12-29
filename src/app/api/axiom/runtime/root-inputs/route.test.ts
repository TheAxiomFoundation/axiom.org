import { compositionScope } from "@/lib/axiom/runtime/composition-readiness";
import { PAUSED_FILES } from "@/lib/axiom/runtime/paused-files";
import { describeRelation } from "@/lib/axiom/runtime/relation-roles";
import { beforeEach, expect, it, vi } from 'vitest';
import { GET } from './route';
import { runtimeProxyGet } from '@/lib/axiom/runtime/api';
vi.mock('@/lib/axiom/runtime/api', () => ({ runtimeProxyGet: vi.fn() }));
beforeEach(() => vi.clearAllMocks());
const request = () => new Request('http://localhost/api/axiom/runtime/root-inputs?root=us%3Astatutes%2F26%2F22');
it('checks the compiled input catalog without running an empty household', async () => {
 vi.mocked(runtimeProxyGet).mockResolvedValue({status:200,body:{status:'ok',data:{inputs:[{name:'income'}]}}});
 const response=await GET(request());
 expect(runtimeProxyGet).toHaveBeenCalledWith('/runtime/root-inputs?root=us%3Astatutes%2F26%2F22',{timeoutMs:20000,fresh:true});
 expect(response.status).toBe(200);
});
it.each([422,429,502,503])('does not cache a failed capability check (%s)',async status=>{
 vi.mocked(runtimeProxyGet).mockResolvedValue({status,body:{status:'error'}});
 const response=await GET(request());
 expect(response.status).toBe(status);
 expect(response.headers.get('cache-control')).toBe('no-store');
});
it('preserves declared metadata without inventing choices for inferred values', async () => {
 const declared = {name:'declared_status',entity:'Person',dtype:'integer',default:7,choices:[{value:7,label:'Declared A'},{value:9,label:'Declared B'}],category:'Declared category',order:2};
 const inferred = {name:'claim_status',entity:'TaxUnit',dtype:'integer',default:0,values:[0,1,2]};
 vi.mocked(runtimeProxyGet).mockResolvedValue({status:200,body:{status:'ok',data:{inputs:[declared,inferred]}}});
 const response = await GET(request());
 const data = (await response.json()).data;
 const inputs = data.inputs;
 expect(inputs).toEqual([declared,inferred]);
 expect(data).toMatchObject({relations:[], relation_membership:'convention'});
 expect(inputs[1].choices).toBeUndefined();
});

vi.mock("@/lib/axiom/runtime/composition-readiness", () => ({compositionScope:vi.fn().mockResolvedValue({readiness:"ready",relations:[]})}));
it('names the five filing statuses of a federal file, and leaves the numbers', async () => {
 const status = {name:'filing_status',entity:'TaxUnit',dtype:'integer',default:0}, income = {name:'adjusted_gross_income',entity:'TaxUnit',dtype:'decimal',default:0};
 const own = {...status,choices:[{value:1,label:'Joint return'}]};
 const inputsOf = async (root: string, inputs: unknown[]) => {
  vi.mocked(runtimeProxyGet).mockResolvedValue({status:200,body:{status:'ok',data:{inputs}}});
  const response = await GET(new Request(`http://localhost/api/axiom/runtime/root-inputs?root=${encodeURIComponent(root)}`));
  return (await response.json()).data.inputs;
 };
 const words = ['Single','Married filing jointly','Married filing separately','Head of household','Qualifying surviving spouse'].map((label, value) => ({value,label}));
 expect(await inputsOf('us:statutes/26/1411#net_investment_income_tax', [status,income])).toEqual([{...status,choices:words},income]);
 expect(await inputsOf('us:statutes/26/1411', [own])).toEqual([own]);
 // The child care credit names only joint and separate returns: the others are everybody else.
 expect(await inputsOf('us:statutes/26/21', [status])).toEqual([{...status,choices:words}]);
 expect(await inputsOf('us:statutes/26/3101/a', [status])).toEqual([status]);
 expect(await inputsOf('us-ok:policies/income_tax/2026_resident_ordinary_core', [status])).toEqual([status]);
});
it('does not advertise Run for unsupported relationship scopes', async () => {
 vi.mocked(runtimeProxyGet).mockResolvedValue({status:200,body:{status:'ok',data:{inputs:[]}}});
 vi.mocked(compositionScope).mockResolvedValueOnce({readiness:'relationships_unsupported',relations:[]});
 const response = await GET(request());
 expect(response.status).toBe(422);
 expect(response.headers.get('cache-control')).toBe('no-store');
});

const roles = (file: string, name: string) => describeRelation({name, kind:'data_relation', data_relation:{arity:2, arguments:['TaxUnit','Person']}}, file);
const EITC = [roles('us:statutes/26/32','qualifying_child_of_tax_unit'), roles('us:statutes/26/151','exemption_individual_of_tax_unit')];
it('offers Run for a several-relation scope only when the runtime accepts explicit roles', async () => {
 vi.mocked(compositionScope).mockResolvedValue({readiness:'roles_required',relations:EITC});
 vi.mocked(runtimeProxyGet).mockResolvedValueOnce({status:200,body:{status:'ok',data:{inputs:[]}}});
 const older = await GET(request());
 expect(older.status).toBe(422);
 const refusal = (await older.json()).error;
 expect(refusal.code).toBe('relationships_unsupported');
 expect(refusal.message).toMatch(/cannot take them yet/);
 const runtimeRelations = EITC.map(relation => ({name:relation.relationId, slot_entities:['TaxUnit','Person'], tuple:['household:1','person:1:{index}'], explicit:true}));
 vi.mocked(runtimeProxyGet).mockResolvedValueOnce({status:200,body:{status:'ok',data:{inputs:[],relation_membership:['convention','explicit'],relations:runtimeRelations.slice(1)}}});
 const mismatched = await GET(request());
 expect(mismatched.status).toBe(422);
 expect((await mismatched.json()).error.message).toMatch(/do not match/);
 vi.mocked(runtimeProxyGet).mockResolvedValueOnce({status:200,body:{status:'ok',data:{inputs:[],relation_membership:['convention','explicit'],relations:runtimeRelations}}});
 const newer = await GET(request());
 expect(newer.status).toBe(200);
 const data = (await newer.json()).data;
 expect(data.relation_membership).toBe('explicit');
 expect(data.relations.map((relation: {legalId: string}) => relation.legalId)).toEqual(['us:statutes/26/32#qualifying_child_of_tax_unit','us:statutes/26/151#exemption_individual_of_tax_unit']);
 vi.mocked(compositionScope).mockResolvedValue({readiness:'ready',relations:[]});
});
it('answers 503 when the closure evidence is unavailable', async () => {
 vi.mocked(runtimeProxyGet).mockResolvedValue({status:200,body:{status:'ok',data:{inputs:[]}}});
 vi.mocked(compositionScope).mockResolvedValueOnce({readiness:'unavailable',relations:[]});
 const response = await GET(request());
 expect(response.status).toBe(503);
 expect(response.headers.get('cache-control')).toBe('no-store');
});

const S22 = [
 describeRelation({name:'taxpayer_or_spouse_of_tax_unit', kind:'data_relation', data_relation:{arity:2, arguments:['TaxUnit','Person']}}, 'us:statutes/26/22'),
 describeRelation({name:'section_22_payment_of_tax_unit', kind:'data_relation', data_relation:{arity:2, arguments:['TaxUnit','Payment']}}, 'us:statutes/26/22'),
];
const s22Runtime = {
 inputs:[{name:'payment_amount',entity:'Payment'}],
 relation_membership:['convention','explicit'],
 relations:[
  {name:'us:statutes/26/22#relation.taxpayer_or_spouse_of_tax_unit', slot_entities:['TaxUnit','Person'], tuple:['household:1','person:1:{index}'], explicit:true},
  {name:'us:statutes/26/22#relation.section_22_payment_of_tax_unit', slot_entities:['TaxUnit','Payment'], tuple:['household:1','payment:1:{index}'], explicit:true},
 ],
};
it('offers Run for 26 USC 22 only when the runtime allocates payments per request', async () => {
 vi.mocked(compositionScope).mockResolvedValue({readiness:'roles_required',relations:S22});
 // A runtime with explicit membership (#267) but no per-request instances.
 vi.mocked(runtimeProxyGet).mockResolvedValueOnce({status:200,body:{status:'ok',data:{...s22Runtime, relations:[s22Runtime.relations[0], {...s22Runtime.relations[1], tuple:['person:1:{index}','household:1'], explicit:false}]}}});
 const older = await GET(request());
 expect(older.status).toBe(422);
 expect((await older.json()).error.message).toMatch(/cannot allocate them yet/);
 // Allocated, but with an id template the Plane does not expect.
 vi.mocked(runtimeProxyGet).mockResolvedValueOnce({status:200,body:{status:'ok',data:{...s22Runtime, instance_kinds:[{entity:'Payment',id_template:'pay:{index}'}]}}});
 const odd = await GET(request());
 expect(odd.status).toBe(422);
 expect((await odd.json()).error.message).toMatch(/do not match/);
 vi.mocked(runtimeProxyGet).mockResolvedValueOnce({status:200,body:{status:'ok',data:{...s22Runtime, instance_kinds:[{entity:'Payment',id_template:'payment:1:{index}'}]}}});
 const newer = await GET(request());
 expect(newer.status).toBe(200);
 const data = (await newer.json()).data;
 expect(data.relation_membership).toBe('explicit');
 expect(data.instance_kinds).toEqual([{entity:'Payment',id_template:'payment:1:{index}'}]);
 expect(data.relations.find((relation: {name: string}) => relation.name === 'section_22_payment_of_tax_unit')).toMatchObject({instanceEntity:'Payment', instanceSlot:1, unitEntity:'TaxUnit'});
});

it.each(PAUSED_FILES)('refuses $root, and a rule in it, before it asks the runtime', async ({root, reason, issue}) => {
 for (const address of [root, `${root}#some_rule`]) {
  const response = await GET(new Request(`http://localhost/api/axiom/runtime/root-inputs?root=${encodeURIComponent(address)}`));
  expect(response.status).toBe(422);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect((await response.json()).error).toEqual({code:'calculation_paused', message:reason, issue});
 }
 expect(runtimeProxyGet).not.toHaveBeenCalled();
});
it.each([
 ["a cash assistance table that isn't listed", "us-md:policies/dhs/fia/im-26-13/2026-tca-tdap-benefit-increase/allowable-tca-monthly-payment"],
 ["a food stamp file", "us:policies/usda/snap/fy-2026-cola/maximum-allotments"],
 ["the food stamp page of the manual that holds a listed page", "us-fl:policies/dcf/ess-program-policy-manual/2600-calculation-of-benefits/page-8"],
])('still gives the inputs of %s: %s', async (_what, root) => {
 vi.mocked(compositionScope).mockResolvedValueOnce({readiness:'ready',relations:[]});
 vi.mocked(runtimeProxyGet).mockResolvedValue({status:200,body:{status:'ok',data:{inputs:[{name:'household_size'}]}}});
 const response = await GET(new Request(`http://localhost/api/axiom/runtime/root-inputs?root=${encodeURIComponent(root)}`));
 expect(response.status).toBe(200);
 expect((await response.json()).data.inputs).toEqual([{name:'household_size'}]);
});
it('refuses a file that takes a listed one in', async () => {
 const paused = PAUSED_FILES[0]!;
 vi.mocked(runtimeProxyGet).mockResolvedValue({status:200,body:{status:'ok',data:{inputs:[]}}});
 vi.mocked(compositionScope).mockResolvedValueOnce({readiness:'paused',relations:[],paused});
 const response = await GET(request());
 expect(response.status).toBe(422);
 expect(response.headers.get('cache-control')).toBe('no-store');
 expect((await response.json()).error).toEqual({code:'calculation_paused', message:paused.reason, issue:paused.issue});
});

it("adds the composition's known errors to the input catalog only when present", async () => {
  const known_errors = [{ file: "be:example", text: "Wrong amount.", issue: "https://github.com/example", rules: ["amount"] }];
  vi.mocked(runtimeProxyGet).mockResolvedValue({ status: 200, body: { data: { inputs: [] } } });
  vi.mocked(compositionScope).mockResolvedValueOnce({ readiness: "ready", relations: [], knownErrors: known_errors });
  expect((await (await GET(request())).json()).data.known_errors).toEqual(known_errors);
  vi.mocked(compositionScope).mockResolvedValueOnce({ readiness: "ready", relations: [] });
  expect(await (await GET(request())).text()).toBe('{"data":{"inputs":[],"relations":[],"relation_membership":"convention"}}');
});
