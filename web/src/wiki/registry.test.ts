import { describe, expect, test } from "bun:test";
import { parseBody } from "@blockmap/shared/wiki";
import "./directives";
import { directiveDefinitions, getDirective } from "./registry";

const CATEGORIES = ["Text", "From the map", "From the wiki"];

describe("directive metadata", () => {
	const defs = directiveDefinitions();

	test("the initial set is registered", () => {
		const names = defs.map((d) => d.name);
		for (const name of [
			"features",
			"map",
			"note",
			"pages",
			"spoiler",
			"warning",
		])
			expect(names).toContain(name);
	});

	test.each(defs.map((d) => [d.name, d] as const))(
		"%s has a title, a one-sentence description, a category and forms",
		(_, def) => {
			expect(def.title.trim()).not.toBe("");
			expect(def.description.trim()).not.toBe("");
			expect(def.description.trim().endsWith(".")).toBe(true);
			expect(CATEGORIES).toContain(def.category);
			expect(def.forms.length).toBeGreaterThan(0);
		},
	);

	test.each(defs.map((d) => [d.name, d] as const))(
		"%s has an example that is the directive it names, in a form it takes",
		(_, def) => {
			expect(def.example.trim()).not.toBe("");
			const nodes = parseBody(def.example).tree.children.flatMap((n) =>
				n.type === "paragraph" ? n.children : [n],
			);
			const directive = nodes.find(
				(n) =>
					n.type === "leafDirective" ||
					n.type === "containerDirective" ||
					n.type === "textDirective",
			);
			expect(directive).toBeDefined();
			if (!directive || !("name" in directive)) return;
			expect(directive.name).toBe(def.name);
			const form =
				directive.type === "containerDirective"
					? "container"
					: directive.type === "leafDirective"
						? "leaf"
						: "text";
			expect(def.forms).toContain(form);
		},
	);

	test.each(defs.map((d) => [d.name, d] as const))(
		"%s documents each attribute, and its example is one of the attributes",
		(_, def) => {
			for (const attribute of def.attributes) {
				expect(attribute.name.trim()).not.toBe("");
				expect(attribute.description.trim()).not.toBe("");
			}
			const top = parseBody(def.example).tree.children[0];
			const example =
				top?.type === "paragraph"
					? top.children.find((c) => c.type === "textDirective")
					: top;
			const written =
				example && "attributes" in example ? (example.attributes ?? {}) : {};
			const documented = new Set(def.attributes.map((a) => a.name));
			for (const name of Object.keys(written)) {
				expect(documented.has(name)).toBe(true);
			}
		},
	);

	test("names are found whatever their case", () => {
		expect(getDirective("NOTE")?.title).toBe("Note");
		expect(getDirective("nothing")).toBeUndefined();
	});
});
