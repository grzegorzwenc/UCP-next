/**
 * Domain objects that live in the repository next to pages. Every one of them is a plain JCR node
 * (see lib/server/ucp.ts for the paths) so the Sling backend stores them without any extra service.
 */
export type AssetType = "image" | "pdf" | "svg" | "file";
/** Accessibility data kept on every asset. Images: alt text per locale (or decorative), long description, caption. Documents: title, language, tagged PDF, text summary. */
export type AssetA11y = { alt?: Record<string, string>; decorative?: boolean; longDescription?: string; caption?: string; title?: string; lang?: string; tagged?: boolean; summary?: string; checkedBy?: string; checkedAt?: string };
export type Asset = { a11y?: AssetA11y; id: string; path: string; name: string; type: AssetType; size: string; folder: string; width?: number; height?: number; data?: string; uploaded?: string; uploadedBy?: string;
  /** files go live separately from pages: a page can only be published once the files it uses are */ status: "draft" | "published"; publishedAt?: string; publishedBy?: string;
  /** Publish with approval: one person or group approves, then the person who asked publishes it */ approval?: AssetApproval; /** archived: out of the library, restorable */ archived?: boolean; /** last change to the file or its details (upload, replace, move, description) */ updatedAt?: string; updatedBy?: string };
export type AssetApproval = { /** what is being approved; default publish */ kind?: "publish" | "unpublish"; state: "waiting" | "approved" | "rejected"; approver: { kind: "group" | "person"; name: string; id?: string; members: string[] }; by: string; at: string; note?: string; decidedBy?: string; decidedAt?: string; reason?: string };

export type Role = "author" | "reviewer" | "publisher" | "admin" | "viewer";
export type PermKey = "read" | "edit" | "review" | "publish" | "manage";
export type Perms = Record<string, Partial<Record<PermKey, boolean>>>; // folder name ("root" = whole site) → grants
export type User = { id: string; path: string; name: string; email: string; role: Role; team: string; perms: Perms };

export type FieldType = "Text" | "Long text" | "Rich text" | "Number" | "Decimal" | "Boolean" | "Date" | "Date & time" | "Select" | "Multi-select" | "Reference" | "Asset" | "Image" | "URL" | "JSON" | "Enum" | "Group" | "List" | "Form reference" | "Blocks";
export type FieldValidation = { min?: number; max?: number; minLength?: number; maxLength?: number; pattern?: string; options?: string[]; referenceModel?: string; unique?: boolean; /** Reference fields: link to many items instead of one. */ multiple?: boolean };
export type ModelField = { k: string; l: string; t: FieldType | string; req: boolean; loc: boolean; desc?: string; default?: string; hidden?: boolean; validation?: FieldValidation };
export type ModelStatus = "draft" | "published" | "modified";
export type Model = {
  id: string; path?: string; name: string; displayName?: string; description?: string; icon?: string; group: "Core" | "Block types" | string; source: string; locked?: boolean;
  status: ModelStatus; version: number; publishedVersion?: number; fields: ModelField[]; publishedFields?: ModelField[];
  lastModified?: string; lastModifiedBy?: string; order?: number;
};
export type ModelVersion = { id: string; version: number; time: string; who: string; note: string; published: boolean; fields: ModelField[] };
export type ModelDiff = { added: ModelField[]; removed: ModelField[]; changed: { before: ModelField; after: ModelField; what: string[] }[]; breaking: string[] };

/** `markets`: local markets that can use it (empty = every market). */
export type Template = { id: string; path: string; name: string; desc: string; blocks: string[]; folder: string; markets: string[] };
export type FormDef = { id: string; name: string; version: number };

export type AuditType = "content" | "publishing" | "permissions" | "system";
export type AuditEvent = { id: string; path: string; time: string; type: AuditType; who: string; text: string; target?: string; level?: "crit" | ""; requestId?: string };

export type TaskKind = "Review" | "SendBiz" | "BizReview" | "Publish" | "Fix" | "Check" | "Finish";
/** `author`: who sent the page for review (for "yours" vs "other people" in My tasks). */
export type Task = { kind: TaskKind; what: string; from: string; author?: string; authorName?: string; /** other people who built the page with the author */ coAuthors?: string[]; /** Jira ticket linked to the page */ jira?: string; /** peer (author's) reviewer and business reviewer of the page, whatever the stage */ peer?: string; peerName?: string; biz?: string; bizName?: string; authorEmail?: string; peerEmail?: string; bizEmail?: string; /** teams given access to the business review */ bizGroups?: string[]; sentAt?: string; due: string; overdueDays: number; assignee?: string; assigneeName?: string; remindedAt?: string; remindedBy?: string; page: { path: string; title: string; status: string; template?: string } };

/** A concrete content item built from a content model (e.g. Product → "HSBC Savings Account"). */
export type EntityValues = Record<string, unknown>;
export type Entity = { id: string; path: string; model: string; title: string; status: "draft" | "published" | "modified"; values: EntityValues; publishedValues?: EntityValues; lastModified?: string; lastModifiedBy?: string; usedOn?: string[]; order?: number; /** Folder inside the model's folder in the entities tree (empty = directly in the model folder). */ folder?: string };
/** Page → entity bindings: alias used in {{alias.field}} tokens → entity path. Stored on the page as ucp:bindings. */
export type Bindings = Record<string, string>;
export type ReviewerOption = { id: string; name: string; team: string; activeReviews: number };

export type Notification = { text: string; when: string; target?: string; level?: string };

/** Review chain: the business review as ordered steps (a group — anyone in it or chosen people — or one person). */
/** Unpublish with approval, on a page: who approves, why, and optionally when it goes offline. */
export type UnpublishRequest = { approver: { kind: "group" | "person"; name: string; id?: string; members: string[] }; by: string; at: string; reason: string; when?: string };
export type ChainStep = { kind: "group" | "person"; name: string; id?: string; members: { id: string; name: string }[]; mode: "anyone" | "people"; people: string[] };
export type ReviewChain = { steps: ChainStep[]; step: number; note?: string; by: string; at: string; history: { step: number; who: string; decision: "approve" | "changes"; note?: string; at: string }[] };
/** Who may decide a step. */
export const stepDeciders = (s: ChainStep): string[] => (s.kind === "person" ? [s.id ?? ""] : s.mode === "people" && s.people.length ? s.people : s.members.map((m) => m.id));
/** The chain stored on a page, if it has one. */
export const chainOf = (meta?: Record<string, unknown>): ReviewChain | null => { const v = meta?.["ucp:chain"]; if (typeof v !== "string") return null; try { const c = JSON.parse(v) as ReviewChain; return c && Array.isArray(c.steps) && c.steps.length ? c : null; } catch { return null; } };
