import type { ComponentChildren, FunctionComponent } from "preact";
import type { DirectiveContext } from "./context";
import type { DirectiveNode } from "./mdast";

export type DirectiveForm = "text" | "leaf" | "container";

export type DirectiveDefinition = {
	name: string;
	/** The forms it accepts: `:name[…]` (text), `::name` (leaf), `:::name` … `:::` (container). */
	forms: readonly DirectiveForm[];
	/**
	 * Renders the directive. It runs as a component, so it may use hooks (to load data, keep state).
	 * Attributes are `node.attributes`; see `directiveAttributes` for them as plain strings.
	 */
	render: (node: DirectiveNode, ctx: DirectiveContext) => ComponentChildren;
};

type Entry = {
	def: DirectiveDefinition;
	Component: FunctionComponent<{ node: DirectiveNode; ctx: DirectiveContext }>;
};

const registry = new Map<string, Entry>();

const key = (name: string) => name.toLowerCase();

/** Adds or replaces a directive. Names are case-insensitive. */
export function registerDirective(def: DirectiveDefinition) {
	registry.set(key(def.name), {
		def,
		Component: (props) => def.render(props.node, props.ctx),
	});
}

export function getDirective(name: string): DirectiveDefinition | undefined {
	return registry.get(key(name))?.def;
}

/** Every registered directive, for completing names in the editor. */
export function directiveDefinitions(): DirectiveDefinition[] {
	return [...registry.values()].map((e) => e.def);
}

/** The component that renders a directive, one per definition so hooks keep their state. */
export function directiveComponent(
	name: string,
): Entry["Component"] | undefined {
	return registry.get(key(name))?.Component;
}

export function directiveForm(node: DirectiveNode): DirectiveForm {
	switch (node.type) {
		case "textDirective":
			return "text";
		case "leafDirective":
			return "leaf";
		case "containerDirective":
			return "container";
	}
}

/** The attributes of a directive as plain strings (`{flag}` is ""). */
export function directiveAttributes(
	node: DirectiveNode,
): Record<string, string> {
	const out: Record<string, string> = {};
	for (const [k, v] of Object.entries(node.attributes ?? {})) out[k] = v ?? "";
	return out;
}
