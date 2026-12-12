/** Source group/row structure: docs/discovery/design-source/09-pricing.source.html.
 * These describe local capabilities, never commercial entitlements. */
export const pricingComparison = [
  { name: "Writing and compilation", rows: [
    ["Collaborators per project", "Your operator and project permissions determine who can join"],
    ["Projects", "Limited by available storage and server policy"],
    ["Source, Split, Visual and PDF views", "Available in the editor"],
    ["Compile timeout", "Your operator sets the time limit for each job"],
    ["Compile servers", "Isolated workers on your own infrastructure"],
    ["Templates", "Create projects from published templates"],
  ] },
  { name: "Collaboration", rows: [
    ["Comments", "Project comments and review threads"],
    ["Track changes", "Suggest edits and review changes when the project allows it"],
    ["Version history", "Compare and restore versions available under your project policy"],
    ["Advanced reference search", "Search project bibliographies locally or connect a remote provider"],
  ] },
  { name: "Git and integrations", rows: [
    ["Git clone and push", "Clone and push with project access and Git credentials"],
    ["GitHub and GitLab sync", "Requires configured connections and credentials"],
    ["Zotero and Mendeley", "Requires configured bibliography providers"],
  ] },
  { name: "AI assistant", rows: [
    ["AI allowance", "Your operator sets usage limits. Provider charges are separate."],
    ["Chat assistant and agent", "Requires configured models and permitted tools"],
    ["Global AI controls", "Your operator selects providers and sets project policies"],
  ] },
  { name: "Groups and security", rows: [
    ["Group licenses", "No license key or commercial seat limit"],
    ["Audit log, user admin, metrics", "Available to authorized administrators"],
    ["SSO and managed accounts", "Requires configured identity providers and organization policy"],
    ["Registration and enrollment", "Your operator sets the rules for joining"],
  ] },
  { name: "Support", rows: [
    ["Documentation", "Installation and recovery guides ship with Quire"],
    ["Priority support", "Only by separate operator agreement"],
    ["Dedicated account manager", "Only by separate operator agreement"],
  ] },
] as const;
