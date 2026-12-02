import { describe, expect, test } from "bun:test";
import { playerHeadUrl, playerOfSlug } from "./playerLinks";

describe("playerOfSlug", () => {
	test("the name of a player's page, underscores kept", () => {
		expect(playerOfSlug("Player:Steve_01")).toBe("Steve_01");
		expect(playerOfSlug("player:omil")).toBe("omil");
		expect(playerOfSlug("Player:Steve 01")).toBe("Steve_01");
	});

	test("other pages and an empty name are not players", () => {
		expect(playerOfSlug("Spawn_Plaza")).toBeNull();
		expect(playerOfSlug("Players")).toBeNull();
		expect(playerOfSlug("Player:")).toBeNull();
		expect(playerOfSlug("")).toBeNull();
	});
});

describe("playerHeadUrl", () => {
	test("by UUID when the link has one, else by name", () => {
		const uuid = "91ceb56f-4c48-4e21-b865-2b07d316950d";
		expect(playerHeadUrl("Player:Omil", uuid)).toBe(
			`/api/players/${uuid}/head.png`,
		);
		expect(playerHeadUrl("Player:Omil")).toBe(
			"/api/players/name%3AOmil/head.png",
		);
		expect(playerHeadUrl("Spawn_Plaza", uuid)).toBeNull();
	});
});
