import type { InputNode, ProgramGraph, RuleNode } from "@/components/axiom/graph-viewer/types";

// CFPB Regulation F modules as partners open them in the Plane: Boolean
// facts on Business / DebtCollectionAction entities, not a household.

const rule = (root: string, name: string, entity: string, ruleDeps: string[], inputDeps: string[]): RuleNode => ({
  legalId: `${root}#${name}`, name, fileLegalId: root, kind: "derived", entity, dtype: "Judgment", period: "Day", unit: null,
  source: null, ruleDeps: ruleDeps.map((dep) => `${root}#${dep}`), inputDeps: inputDeps.map((dep) => `${root}#${dep}`), relationDeps: [],
});
const input = (root: string, name: string, entity: string): InputNode => ({ legalId: `${root}#${name}`, name, fileLegalId: root, entity });

/** Disputes: the live compose graph for `us:regulations/12-cfr/1006/38` (axiom.org, 2026-11-30),
 *  trimmed to the fields the Run form reads. Input ids carry no `input.`
 *  prefix, as the live graph serves them. */
export const regF1006_38: ProgramGraph = {
  rules: [
    rule("us:regulations/12-cfr/1006/38", "duplicative_dispute", "Business", [], ["written_dispute_submitted_within_validation_period", "dispute_is_substantially_the_same_as_earlier_written_in_period_dispute", "earlier_dispute_requirements_of_paragraph_d_2_i_satisfied", "dispute_includes_new_and_material_supporting_information"]),
    rule("us:regulations/12-cfr/1006/38", "collection_overshadows_disclosed_rights", "Business", [], ["collection_activity_or_communication_during_validation_period", "activity_or_communication_overshadows_or_is_inconsistent_with_disclosed_rights", "activity_is_use_of_model_form_b_1_in_manner_described_in_section_1006_34_d_2"]),
    rule("us:regulations/12-cfr/1006/38", "original_creditor_request_collection_must_cease", "Business", [], ["written_original_creditor_information_request_submitted_within_validation_period", "original_creditor_information_request_received_by_debt_collector", "original_creditor_information_sent_in_required_manner", "current_and_original_creditor_same", "reasonably_determined_same_creditor", "consumer_notified_same_creditor_in_writing_or_electronically_in_required_manner", "consumer_referred_to_previous_validation_information"]),
    rule("us:regulations/12-cfr/1006/38", "dispute_collection_must_cease", "Business", [], ["written_dispute_submitted_within_validation_period", "dispute_received_by_debt_collector", "verification_or_judgment_sent_in_required_manner", "debt_collector_reasonably_determined_dispute_is_duplicative", "duplicative_dispute_notice_with_reasons_and_earlier_response_reference_sent_in_required_manner"]),
    rule("us:regulations/12-cfr/1006/38", "failure_to_dispute_is_legal_admission", "Person", [], []),
  ],
  inputs: [
    input("us:regulations/12-cfr/1006/38", "written_dispute_submitted_within_validation_period", "Business"),
    input("us:regulations/12-cfr/1006/38", "dispute_is_substantially_the_same_as_earlier_written_in_period_dispute", "Business"),
    input("us:regulations/12-cfr/1006/38", "earlier_dispute_requirements_of_paragraph_d_2_i_satisfied", "Business"),
    input("us:regulations/12-cfr/1006/38", "dispute_includes_new_and_material_supporting_information", "Business"),
    input("us:regulations/12-cfr/1006/38", "collection_activity_or_communication_during_validation_period", "Business"),
    input("us:regulations/12-cfr/1006/38", "activity_or_communication_overshadows_or_is_inconsistent_with_disclosed_rights", "Business"),
    input("us:regulations/12-cfr/1006/38", "activity_is_use_of_model_form_b_1_in_manner_described_in_section_1006_34_d_2", "Business"),
    input("us:regulations/12-cfr/1006/38", "written_original_creditor_information_request_submitted_within_validation_period", "Business"),
    input("us:regulations/12-cfr/1006/38", "original_creditor_information_request_received_by_debt_collector", "Business"),
    input("us:regulations/12-cfr/1006/38", "original_creditor_information_sent_in_required_manner", "Business"),
    input("us:regulations/12-cfr/1006/38", "current_and_original_creditor_same", "Business"),
    input("us:regulations/12-cfr/1006/38", "reasonably_determined_same_creditor", "Business"),
    input("us:regulations/12-cfr/1006/38", "consumer_notified_same_creditor_in_writing_or_electronically_in_required_manner", "Business"),
    input("us:regulations/12-cfr/1006/38", "consumer_referred_to_previous_validation_information", "Business"),
    input("us:regulations/12-cfr/1006/38", "dispute_received_by_debt_collector", "Business"),
    input("us:regulations/12-cfr/1006/38", "verification_or_judgment_sent_in_required_manner", "Business"),
    input("us:regulations/12-cfr/1006/38", "debt_collector_reasonably_determined_dispute_is_duplicative", "Business"),
    input("us:regulations/12-cfr/1006/38", "duplicative_dispute_notice_with_reasons_and_earlier_response_reference_sent_in_required_manner", "Business"),
  ],
  relations: [],
  ownOutputs: ["us:regulations/12-cfr/1006/38#duplicative_dispute", "us:regulations/12-cfr/1006/38#collection_overshadows_disclosed_rights", "us:regulations/12-cfr/1006/38#original_creditor_request_collection_must_cease", "us:regulations/12-cfr/1006/38#dispute_collection_must_cease", "us:regulations/12-cfr/1006/38#failure_to_dispute_is_legal_admission"],
  terminalOutputs: ["us:regulations/12-cfr/1006/38#duplicative_dispute", "us:regulations/12-cfr/1006/38#collection_overshadows_disclosed_rights", "us:regulations/12-cfr/1006/38#original_creditor_request_collection_must_cease", "us:regulations/12-cfr/1006/38#dispute_collection_must_cease", "us:regulations/12-cfr/1006/38#failure_to_dispute_is_legal_admission"],
};

/** Time-barred debt: the live compose graph for `us:regulations/12-cfr/1006/26` (axiom.org, 2026-11-30),
 *  trimmed to the fields the Run form reads. Input ids carry no `input.`
 *  prefix, as the live graph serves them. */
export const regF1006_26: ProgramGraph = {
  rules: [
    rule("us:regulations/12-cfr/1006/26", "statute_of_limitations_expired", "DebtCollectionAction", [], ["applicable_statute_of_limitations_has_expired"]),
    rule("us:regulations/12-cfr/1006/26", "time_barred_debt", "DebtCollectionAction", ["statute_of_limitations_expired"], []),
    rule("us:regulations/12-cfr/1006/26", "legal_action_prohibited", "DebtCollectionAction", ["time_barred_debt"], ["debt_collector_action_concerns_consumer", "debt_collector_brings_or_threatens_legal_action_to_collect_debt", "proof_of_claim_filed_in_connection_with_bankruptcy_proceeding"]),
  ],
  inputs: [
    input("us:regulations/12-cfr/1006/26", "applicable_statute_of_limitations_has_expired", "DebtCollectionAction"),
    input("us:regulations/12-cfr/1006/26", "debt_collector_action_concerns_consumer", "DebtCollectionAction"),
    input("us:regulations/12-cfr/1006/26", "debt_collector_brings_or_threatens_legal_action_to_collect_debt", "DebtCollectionAction"),
    input("us:regulations/12-cfr/1006/26", "proof_of_claim_filed_in_connection_with_bankruptcy_proceeding", "DebtCollectionAction"),
  ],
  relations: [],
  ownOutputs: ["us:regulations/12-cfr/1006/26#statute_of_limitations_expired", "us:regulations/12-cfr/1006/26#time_barred_debt", "us:regulations/12-cfr/1006/26#legal_action_prohibited"],
  terminalOutputs: ["us:regulations/12-cfr/1006/26#statute_of_limitations_expired", "us:regulations/12-cfr/1006/26#time_barred_debt", "us:regulations/12-cfr/1006/26#legal_action_prohibited"],
};

/** The five facts `dispute_collection_must_cease` reads (12 CFR 1006.38(d)(2)). */
export const DISPUTE_CEASE_INPUTS = [
  "written_dispute_submitted_within_validation_period",
  "dispute_received_by_debt_collector",
  "verification_or_judgment_sent_in_required_manner",
  "debt_collector_reasonably_determined_dispute_is_duplicative",
  "duplicative_dispute_notice_with_reasons_and_earlier_response_reference_sent_in_required_manner",
];
