import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import fc from "fast-check";
import { HouseholdComposer, groupHouseholdInputs } from "./household-composer";
const fields = [{name: "income", label: "income", entity: "TaxUnit"}, {name: "age", label: "age", entity: "Person"}];
it("places inputs directly under their owning entity and targets the selected person", () => {
  const onAddPerson = vi.fn(), onRemovePerson = vi.fn(), renderControl = vi.fn((field, member) => <input aria-label={`${field.name}:${member ?? "primary"}`} />);
  render(<HouseholdComposer fields={fields} members={["person_2"]} canAddPeople running={false} onAddPerson={onAddPerson} onRemovePerson={onRemovePerson} renderControl={renderControl} />);
  expect(screen.getByRole("textbox", {name: "income:primary"})).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", {name: "Person 2"}));
  expect(screen.getByRole("textbox", {name: "age:person_2"})).toBeInTheDocument();
  expect(screen.queryByRole("textbox", {name: "income:primary"})).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", {name: /Add person/}));
  expect(onAddPerson).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", {name: "Remove Person 2"}));
  expect(onRemovePerson).toHaveBeenCalledWith("person_2");
});
it("says under a question how to count the entry, and still narrows to what feeds the selected rule", () => {
  const helped = [{ ...fields[0], help: "Net earnings, not the profit." }, { name: "rent", label: "rent", entity: "TaxUnit" }];
  const props = { fields: helped, members: [], canAddPeople: false, running: false, onAddPerson: vi.fn(), onRemovePerson: vi.fn(), renderControl: () => <input /> };
  const { rerender } = render(<HouseholdComposer {...props} />);
  expect(screen.getByText("Net earnings, not the profit.").closest("label")).toHaveTextContent(/^Income/);
  rerender(<HouseholdComposer {...props} focus={{ id: "test#shelter", label: "Shelter", names: new Set(["rent"]) }} />);
  expect(screen.queryByText("Net earnings, not the profit.")).not.toBeInTheDocument();
  expect(screen.getByText(/Showing the one input/)).toHaveTextContent("Showing the one input that feeds Shelter.");
});
it("shows how to count an entry in place of what every waiting number says", () => {
  const waiting = { name: "count", label: "count", entity: "TaxUnit", hint: "Enter the number, or 0 if there are none" };
  const props = { members: [], canAddPeople: false, running: false, onAddPerson: vi.fn(), onRemovePerson: vi.fn(), renderControl: () => <input /> };
  const { rerender } = render(<HouseholdComposer {...props} fields={[waiting]} />);
  expect(screen.getByText(waiting.hint)).toBeInTheDocument();
  rerender(<HouseholdComposer {...props} fields={[{ ...waiting, help: "Count 1 for each." }]} />);
  expect(screen.getByText("Count 1 for each.")).toBeInTheDocument();
  expect(screen.queryByText(waiting.hint)).not.toBeInTheDocument();
});
it("does not offer unsupported entity creation and recovers when a selected person is removed", () => {
  const props = {fields, members: ["person_2"], canAddPeople: false, running: false, onAddPerson: vi.fn(), onRemovePerson: vi.fn(), renderControl: () => <input />};
  const {rerender} = render(<HouseholdComposer {...props} />);
  expect(screen.queryByRole("button", {name: /Add person/})).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", {name: "Person 2"}));
  rerender(<HouseholdComposer {...props} members={[]} />);
  expect(screen.getByRole("region", {name: /Tax Unit inputs|TaxUnit inputs/})).toBeInTheDocument();
});

it("sorts uncategorized inputs alphabetically without interpreting their names", () => {
 const inputs = ["taxpayer_earned_income_for_cdcc", "filing_status", "age", "spouse_earned_income_for_cdcc"].map(name => ({name, label: name}));
 const grouped = groupHouseholdInputs(inputs);
 expect(groupHouseholdInputs([...inputs].reverse())).toEqual(grouped);
 expect(grouped).toHaveLength(1);
 expect(grouped[0].title).toBe("");
 expect(grouped[0].fields.map(field => field.name)).toEqual(["age", "filing_status", "spouse_earned_income_for_cdcc", "taxpayer_earned_income_for_cdcc"]);
});
it("uses explicit categories and ordering even when names suggest something else", () => {
 const groups = groupHouseholdInputs([
  {name: "age", label: "Age", category: "Declared category", order: 2},
  {name: "income", label: "Income", category: "Declared category", order: 1},
  {name: "filing_status", label: "Filing status"},
 ]);
 expect(groups.map(group => group.title)).toEqual(["Declared category", ""]);
 expect(groups[0].fields.map(field => field.name)).toEqual(["income", "age"]);
});
it("does not infer tax-unit membership or assign unknown inputs to Household", () => {
 render(<HouseholdComposer fields={[...fields, {name:"other",label:"Other"}]} members={[]} canAddPeople running={false} onAddPerson={vi.fn()} onRemovePerson={vi.fn()} renderControl={() => <input />} />);
 const people = screen.getByRole("region", {name:"People"});
 expect(screen.getByRole("region", {name:"Tax Unit"})).not.toContainElement(people);
 expect(screen.getByRole("button", {name:"Unspecified Entity"})).toBeInTheDocument();
});
it("searches across entities and edits each result on its owning person", () => {
 const renderControl = vi.fn((field, member) => <input aria-label={`${field.name}:${member ?? 'primary'}`} />);
 render(<HouseholdComposer fields={fields} members={["person_2"]} canAddPeople running={false} onAddPerson={vi.fn()} onRemovePerson={vi.fn()} renderControl={renderControl} />);
 const search = screen.getByRole("searchbox", {name:"Find inputs across all entities"});
 fireEvent.change(search, {target:{value:"age"}});
 expect(screen.getByRole("region", {name:"Person 1 fields"})).toBeInTheDocument();
 expect(screen.getByRole("textbox", {name:"age:person_2"})).toBeInTheDocument();
 expect(screen.queryByRole("textbox", {name:"income:primary"})).not.toBeInTheDocument();
 fireEvent.change(search, {target:{value:"tax unit"}});
 expect(screen.getByRole("textbox", {name:"income:primary"})).toBeInTheDocument();
 fireEvent.change(search, {target:{value:"unmatched"}});
 expect(screen.getByText("No matching inputs across the scenario.")).toBeInTheDocument();
 fireEvent.click(screen.getByRole("button", {name:"Clear"}));
 expect(screen.getByRole("region", {name:"Tax Unit inputs"})).toBeInTheDocument();
});

it("gives relationship roles their own composition entry", () => {
 render(<HouseholdComposer fields={fields} members={["person_2"]} canAddPeople running={false} onAddPerson={vi.fn()} onRemovePerson={vi.fn()} renderControl={() => <input />} relationships={<p>role grid</p>} />);
 expect(screen.queryByText("role grid")).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole("button", {name:"Relationships"}));
 expect(screen.getByText("role grid")).toBeInTheDocument();
 expect(screen.getByRole("region", {name:"Relationship roles panel"})).toBeInTheDocument();
 fireEvent.change(screen.getByRole("searchbox", {name:"Find inputs across all entities"}), {target:{value:"age"}});
 expect(screen.queryByText("role grid")).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole("button", {name:"Clear"}));
 fireEvent.click(screen.getByRole("button", {name:"Person 2"}));
 expect(screen.queryByText("role grid")).not.toBeInTheDocument();
});
it("offers no relationships entry when the scope declares none", () => {
 render(<HouseholdComposer fields={fields} members={[]} canAddPeople running={false} onAddPerson={vi.fn()} onRemovePerson={vi.fn()} renderControl={() => <input />} />);
 expect(screen.queryByRole("button", {name:"Relationships"})).not.toBeInTheDocument();
});

it("gives a per-request kind its own branch of instances, each with its own answers", () => {
  const paymentFields = [...fields, {name: "payment_amount", label: "payment_amount", entity: "Payment"}];
  const onAdd = vi.fn(), onRemove = vi.fn();
  const renderControl = vi.fn((field, member) => <input aria-label={`${field.name}:${member ?? "primary"}`} />);
  const props = {fields: paymentFields, members: [], canAddPeople: true, running: false, onAddPerson: vi.fn(), onRemovePerson: vi.fn(), renderControl};
  const {rerender} = render(<HouseholdComposer {...props} collections={[{entity: "Payment", items: [], max: 12, onAdd, onRemove}]} />);
  // No payments yet: no flat Payment entry, an empty branch, an add button.
  const branch = screen.getByRole("region", {name: "Payments"});
  expect(branch).toHaveTextContent("No payments in this scenario.");
  expect(screen.queryByRole("button", {name: "Payment"})).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", {name: /Add payment/}));
  expect(onAdd).toHaveBeenCalledOnce();
  rerender(<HouseholdComposer {...props} collections={[{entity: "Payment", items: ["payment_1", "payment_3"], max: 12, onAdd, onRemove}]} />);
  fireEvent.click(screen.getByRole("button", {name: "Payment 3"}));
  expect(screen.getByRole("textbox", {name: "payment_amount:payment_3"})).toBeInTheDocument();
  expect(screen.queryByRole("textbox", {name: "payment_amount:primary"})).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", {name: "Remove Payment 1"}));
  expect(onRemove).toHaveBeenCalledWith("payment_1");
  // At the cap, adding is disabled.
  rerender(<HouseholdComposer {...props} collections={[{entity: "Payment", items: ["payment_1", "payment_2"], max: 2, onAdd, onRemove}]} />);
  expect(screen.getByRole("button", {name: /Add payment/})).toBeDisabled();
  // Search reaches every instance's fields.
  fireEvent.change(screen.getByRole("searchbox"), {target: {value: "payment amount"}});
  expect(screen.getByRole("textbox", {name: "payment_amount:payment_1"})).toBeInTheDocument();
  expect(screen.getByRole("textbox", {name: "payment_amount:payment_2"})).toBeInTheDocument();
});

describe("a selected rule's inputs", () => {
  const facts = ["dispute_received", "written_dispute", "model_form", "overshadows"].map(name => ({ name, label: name, entity: "Business" }));
  const focus = { id: "r#dispute_collection_must_cease", label: "Dispute Collection Must Cease", names: new Set(["written_dispute", "dispute_received"]) };
  const props = { members: [], canAddPeople: false, running: false, onAddPerson: vi.fn(), onRemovePerson: vi.fn(), renderControl: (field: { name: string }) => <input aria-label={field.name} /> };
  const shown = () => screen.getAllByRole("textbox").map(input => input.getAttribute("aria-label"));

  it("shows only the inputs the selected rule reads, and the rest on request, after them", () => {
    const categorized = facts.map(field => field.name === "model_form" ? { ...field, category: "Disclosure" } : field);
    render(<HouseholdComposer {...props} fields={categorized} focus={focus} />);
    expect(shown()).toEqual(["dispute_received", "written_dispute"]);
    expect(screen.getByText(/Showing the 2 inputs that feed/)).toHaveTextContent("Showing the 2 inputs that feed Dispute Collection Must Cease.");
    fireEvent.click(screen.getByRole("button", { name: "Show all 4 inputs" }));
    expect(shown()).toEqual(["dispute_received", "written_dispute", "model_form", "overshadows"]);
    expect(screen.getAllByRole("group").map(group => group.querySelector("legend")?.textContent)).toEqual(["Feeds Dispute Collection Must Cease", "Disclosure", "Other inputs"]);
    expect(screen.getByText(/appear first within each entity/)).toHaveTextContent("Inputs that feed Dispute Collection Must Cease appear first within each entity.");
    fireEvent.click(screen.getByRole("button", { name: "Show only those 2" }));
    expect(shown()).toEqual(["dispute_received", "written_dispute"]);
  });

  it("always shows an input the run waits for, though the selected rule doesn't read it", () => {
    const waited = facts.map(field => field.name === "model_form" ? { ...field, hint: "The form that was sent" } : field);
    render(<HouseholdComposer {...props} fields={waited} focus={focus} />);
    expect(shown()).toEqual(["dispute_received", "written_dispute", "model_form"]);
    expect(screen.getByText("The form that was sent")).toBeInTheDocument();
  });

  it("offers to narrow only where that hides an input, and says what stays", () => {
    const asked = (name: string) => facts.map(field => field.name === name ? { ...field, hint: "Was a form sent?" } : field);
    const one = { ...focus, names: new Set(["written_dispute"]) };
    const { rerender } = render(<HouseholdComposer {...props} fields={asked("model_form").filter(({ name }) => ["written_dispute", "model_form"].includes(name))} focus={one} />);
    expect(shown()).toHaveLength(2);
    expect(screen.queryByText(/that feeds?/)).toBeNull();
    expect(screen.queryByRole("button", { name: /^Show/ })).toBeNull();
    rerender(<HouseholdComposer {...props} fields={asked("model_form")} focus={one} />);
    expect(shown()).toEqual(["written_dispute", "model_form"]);
    expect(screen.getByText(/Showing the one input/)).toHaveTextContent("Showing the one input that feeds Dispute Collection Must Cease, and what the program itself asks for.");
    fireEvent.click(screen.getByRole("button", { name: "Show all 4 inputs" }));
    expect(shown()).toHaveLength(4);
    fireEvent.click(screen.getByRole("button", { name: "Show fewer inputs" }));
    expect(shown()).toEqual(["written_dispute", "model_form"]);
  });

  it("puts what feeds the rule first, under its own heading, also where no input is hidden", () => {
    // No question here: a run waits for the allowance.
    const fields = [{ name: "allowance", label: "allowance", entity: "Household", hint: "The amount for the household's size" }, { name: "wages", label: "wages", entity: "Household" }];
    render(<HouseholdComposer {...props} fields={fields} focus={{ id: "r#benefit", label: "Benefit", names: new Set(["wages"]) }} />);
    expect(shown()).toEqual(["wages", "allowance"]);
    expect(screen.getAllByRole("group").map(group => group.querySelector("legend")?.textContent)).toEqual(["Feeds Benefit", "Other inputs"]);
    expect(screen.queryByRole("button", { name: /^Show/ })).toBeNull();
  });

  it("preserves declared categories when Show all puts feeding inputs first", () => {
    const categoryLists = fc.shuffledSubarray(["Disputes", "Requests", "Disclosure"], { minLength: 1 });
    fc.assert(fc.property(categoryLists, (categories) => {
      const feeding = categories.map((category, index) => ({ name: `fact_${index}`, label: `Fact ${index}`, category, entity: "Business" }));
      const other = { name: "model_form", label: "Model form", category: "Disclosure", entity: "Business" };
      const fields = [other, ...feeding];
      const view = render(<HouseholdComposer {...props} fields={fields} focus={{ ...focus, names: new Set(feeding.map(field => field.name)) }} />);
      try {
        fireEvent.click(view.getByRole("button", { name: `Show all ${fields.length} inputs` }));
        expect(view.getAllByRole("textbox").at(-1)).toHaveAccessibleName(other.name);
        for (const field of fields) {
          const group = view.getByRole("textbox", { name: field.name }).closest("fieldset");
          expect(group).toHaveAccessibleName(field.category);
        }
      } finally {
        view.unmount();
      }
    }), { examples: [[["Disputes"]]], numRuns: 20 });
  });

  it("searches every input, the selected rule's first", () => {
    render(<HouseholdComposer {...props} fields={facts} focus={focus} />);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "dispute" } });
    expect(shown()).toEqual(["dispute_received", "written_dispute"]);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "model" } });
    expect(shown()).toEqual(["model_form"]);
  });

  it("starts narrowed again for a new selection, and says so for one input", () => {
    const { rerender } = render(<HouseholdComposer {...props} fields={facts} focus={focus} />);
    fireEvent.click(screen.getByRole("button", { name: "Show all 4 inputs" }));
    rerender(<HouseholdComposer {...props} fields={facts} focus={{ id: "r#overshadowing", label: "Overshadowing", names: new Set(["overshadows"]) }} />);
    expect(shown()).toEqual(["overshadows"]);
    expect(screen.getByText(/Showing the one input that feeds/)).toHaveTextContent("Showing the one input that feeds Overshadowing.");
    fireEvent.click(screen.getByRole("button", { name: "Show all 4 inputs" }));
    expect(screen.getByRole("button", { name: "Show only that one" })).toBeInTheDocument();
  });

  it("narrows nothing when the rule reads every input or none of them", () => {
    const { rerender } = render(<HouseholdComposer {...props} fields={facts} focus={{ ...focus, names: new Set(facts.map(fact => fact.name)) }} />);
    expect(shown()).toHaveLength(4);
    expect(screen.queryByText(/inputs that feed/)).toBeNull();
    rerender(<HouseholdComposer {...props} fields={facts} focus={{ ...focus, names: new Set() }} />);
    expect(shown()).toHaveLength(4);
    expect(screen.queryByRole("button", { name: /Show all/ })).toBeNull();
  });

  it("says when an entity it lists has none of the selected rule's inputs", () => {
    const withPayments = [...facts, { name: "payment_amount", label: "payment_amount", entity: "Payment" }];
    render(<HouseholdComposer {...props} fields={withPayments} focus={focus} collections={[{ entity: "Payment", items: ["payment_1"], max: 4, onAdd: vi.fn(), onRemove: vi.fn() }]} />);
    fireEvent.click(screen.getByRole("button", { name: "Payment 1" }));
    expect(screen.getByText("No Payment 1 input feeds Dispute Collection Must Cease.")).toBeInTheDocument();
  });

  it("keeps the People branch and its members when no Person input feeds the rule", () => {
    // A unit rule can read who belongs (a member count) through a relation.
    const unitFacts = [{ name: "unit_income", label: "unit_income", entity: "TaxUnit" }, { name: "unit_size", label: "unit_size", entity: "TaxUnit" }, { name: "age", label: "age", entity: "Person" }];
    const onRemovePerson = vi.fn();
    render(<HouseholdComposer {...props} fields={unitFacts} members={["person_2"]} canAddPeople onRemovePerson={onRemovePerson} focus={{ id: "r#credit", label: "Credit", names: new Set(["unit_income"]) }} />);
    expect(shown()).toEqual(["unit_income"]);
    const people = screen.getByRole("region", { name: "People" });
    expect(within(people).getByRole("button", { name: /Add person/ })).toBeInTheDocument();
    fireEvent.click(within(people).getByRole("button", { name: "Remove Person 2" }));
    expect(onRemovePerson).toHaveBeenCalledWith("person_2");
    fireEvent.click(within(people).getByRole("button", { name: "Person 2" }));
    expect(screen.getByText("No Person 2 input feeds Credit.")).toBeInTheDocument();
  });

  it("asks for an instance when the rule's inputs all belong to a kind with none yet", () => {
    const withPayments = [{ name: "unit_income", label: "unit_income", entity: "TaxUnit" }, { name: "payment_amount", label: "payment_amount", entity: "Payment" }];
    render(<HouseholdComposer {...props} fields={withPayments} focus={{ id: "r#credit", label: "Credit", names: new Set(["payment_amount"]) }} collections={[{ entity: "Payment", items: [], max: 4, onAdd: vi.fn(), onRemove: vi.fn() }]} />);
    expect(screen.getByText("The inputs that feed Credit belong to payments; add one to answer them.")).toBeInTheDocument();
    expect(screen.queryByText(/No .* input feeds/)).toBeNull();
  });

  it("stays on the entity it shows when the whole list comes back", () => {
    const twoEntities = [{ name: "firm_size", label: "firm_size", entity: "Business" }, { name: "dispute_received", label: "dispute_received", entity: "DebtCollectionAction" }];
    render(<HouseholdComposer {...props} fields={twoEntities} focus={{ ...focus, names: new Set(["dispute_received"]) }} />);
    expect(screen.getByRole("region", { name: "Debt Collection Action inputs" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show all 2 inputs" }));
    expect(screen.getByRole("region", { name: "Debt Collection Action inputs" })).toBeInTheDocument();
    expect(shown()).toEqual(["dispute_received"]);
  });

  it("drops the narrowing note while searching, where every input is in reach", () => {
    render(<HouseholdComposer {...props} fields={facts} focus={focus} />);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "model" } });
    expect(screen.queryByText(/inputs that feed/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Show all/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.getByRole("button", { name: "Show all 4 inputs" })).toBeInTheDocument();
  });

  it("names the composition and its fallback without assuming a household", () => {
    render(<HouseholdComposer {...props} fields={[]} />);
    expect(screen.getByRole("navigation", { name: "Scenario composition" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Inputs" })).toBeInTheDocument();
  });
});
