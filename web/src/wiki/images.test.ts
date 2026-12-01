import { describe, expect, test } from "bun:test";
import { altFromName, imageFileProblem, nameOf } from "./images";

const file = (name: string, type = "image/png", size = 10) =>
	new File([new Uint8Array(size)], name, { type });

describe("wiki pictures", () => {
	test("a pasted picture gets a name of its own; others keep theirs", () => {
		expect(nameOf(file("keep.png"))).toBe("keep.png");
		expect(nameOf(file("image.png"))).toMatch(
			/^picture-\d{4}-\d\d-\d\d-\d\d-\d\d-\d\d\.png$/,
		);
		expect(nameOf(file("image.jpeg", "image/jpeg"))).toEndWith(".jpg");
	});

	test("only pictures the wiki takes", () => {
		expect(imageFileProblem(file("a.png"))).toBeNull();
		expect(imageFileProblem(file("a.svg", "image/svg+xml"))).not.toBeNull();
		expect(imageFileProblem(file("a.txt", "text/plain"))).not.toBeNull();
	});

	test("what a picture shows, from its name", () => {
		expect(altFromName("spawn-plaza_2.png")).toBe("spawn plaza 2");
		expect(altFromName("keep (3).webp")).toBe("keep");
	});
});
