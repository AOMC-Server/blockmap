import type { ParsedBody } from "@blockmap/shared/wiki";

/** The syntax tree types `parseBody` produces, taken from it so this package needs no mdast dependency of its own. */
export type Root = ParsedBody["tree"];
export type Content = Root["children"][number];
export type Nodes = Root | Content;
export type NodeOf<T extends Nodes["type"]> = Extract<Nodes, { type: T }>;
export type DirectiveNode =
	| NodeOf<"textDirective">
	| NodeOf<"leafDirective">
	| NodeOf<"containerDirective">;
