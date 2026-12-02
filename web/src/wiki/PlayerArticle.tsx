import {
	Badge,
	Count,
	Empty,
	ErrorBox,
	Loading,
	Segmented,
} from "@aomc-server/block-ui";
import { formatTime } from "@aomc-server/block-ui/format";
import { useAsync } from "@aomc-server/block-ui/hooks";
import type { Dye } from "@blockmap/shared/colors";
import { isUuid, type Player } from "@blockmap/shared/players";
import { MAX_NICKNAME_SOURCE, nicknameError } from "@blockmap/shared/quicktext";
import { playerTitle } from "@blockmap/shared/wiki";
import { useEffect, useState } from "preact/hooks";
import { api, attempt, showNotice } from "../api";
import { copyText } from "../clipboard";
import { TYPE_LABEL } from "../featureInfo";
import {
	featureMapUrl,
	groupPlayerFeatures,
	type PlayerFeature,
	type PlayerFeatureRole,
	playerBodyUrl,
	playerPageUrl,
} from "../players";
import { navigate } from "../router";
import { currentMap, isModerator, readOnly } from "../state";
import { Banner } from "../ui/icons";
import { PlayerHead, PlayerName, playerLabel } from "../ui/PlayerHead";
import { ArticleRoute, EmptyText } from "./Article";
import { wikiWritable } from "./data";
import { EditorRoute } from "./Editor";
import { WikiFrame } from "./Frame";
import { HistoryRoute } from "./History";
import { reloadWiki, wikiTick } from "./live";
import { playerHref } from "./route";
import { goto } from "./router";

/** What the server knows of a player: GET /api/players/:id. */
async function fetchPlayer(key: string) {
	const res = await attempt(() =>
		api.api.players[":id"].$get({ param: { id: key } }),
	);
	if (!res.ok)
		throw new Error(res.status === 404 ? "Player not found." : res.error);
	return res.body;
}

export type PlayerData = Awaited<ReturnType<typeof fetchPlayer>>;

/** A player's data, loaded again after any wiki change (their page may have been linked). */
export function usePlayer(key: string | null) {
	return useAsync(
		() => (key === null ? Promise.resolve(null) : fetchPlayer(key)),
		[key],
		{ refresh: wikiTick },
	);
}

/** /players/<id or UUID>: goes to the player's page, `Player:<name>`. */
export function PlayerRoute(props: { playerKey: string }) {
	const state = usePlayer(props.playerKey);
	const player = state.data?.player;
	useEffect(() => {
		if (player) goto(playerHref(player), true);
	}, [player?.uuid, player?.name]);
	return (
		<WikiFrame title={player?.name ?? "Player"}>
			{state.error ? (
				<ErrorBox message={state.error} onRetry={state.reload} />
			) : (
				<Loading />
			)}
		</WikiFrame>
	);
}

/**
 * The player a `Player:<name>` address is about: the one with the UUID when it is given, else the
 * one called that now, else the one whose page has that title (they have changed their name).
 */
async function resolvePlayer(
	name: string,
	uuid: string | null,
): Promise<PlayerData | null> {
	const tryKey = async (key: string) => {
		try {
			return await fetchPlayer(key);
		} catch {
			return null;
		}
	};
	if (uuid && isUuid(uuid)) {
		const byUuid = await tryKey(uuid);
		if (byUuid) return byUuid;
	}
	const byName = await tryKey(`name:${name}`);
	if (byName) return byName;
	const linked = await attempt(() =>
		api.api.wiki.pages[":slug"].linked.$get({
			param: { slug: playerTitle(name) },
		}),
	);
	const owner = linked.ok ? linked.body.players[0] : undefined;
	return owner ? tryKey(String(owner.id)) : null;
}

/**
 * `Player:<name>[/edit|/history]`: a player's page. Their card and builds are always there; the
 * text is the page they have, which editors start from here.
 */
export function PlayerPageRoute(props: {
	name: string;
	uuid: string | null;
	view: "view" | "edit" | "history";
	diff: [number, number] | null;
}) {
	const { name, uuid, view } = props;
	const state = useAsync(() => resolvePlayer(name, uuid), [name, uuid], {
		refresh: wikiTick,
	});
	const data = state.data;
	const player = data?.player;
	// The address names the player as they are now, with their UUID.
	const canonical = player ? playerHref(player, view) : null;
	useEffect(() => {
		if (!canonical) return;
		const here = decodeURIComponent(`${location.pathname}${location.search}`);
		if (here.toLowerCase() !== decodeURIComponent(canonical).toLowerCase())
			goto(`${canonical}${location.hash}`, true);
	}, [canonical]);

	if (data === null && !state.error)
		return (
			<WikiFrame title={name}>
				{state.loading ? (
					<Loading />
				) : (
					<Empty>
						No player on the map is called {name}. Players are added on the map,
						as the owners and builders of features.
					</Empty>
				)}
			</WikiFrame>
		);
	if (!data)
		return (
			<WikiFrame title={name}>
				<ErrorBox
					message={state.error ?? "Could not load the player."}
					onRetry={state.reload}
				/>
			</WikiFrame>
		);
	const page =
		data.player.page && !data.player.page.deleted ? data.player.page : null;
	if (page && view === "edit")
		return <EditorRoute key={`edit:${page.slug}`} slug={page.slug} />;
	if (page && view === "history")
		return (
			<HistoryRoute
				key={`history:${page.slug}`}
				slug={page.slug}
				diff={props.diff}
			/>
		);
	if (page)
		return (
			<ArticleRoute key={`page:${page.slug}`} slug={page.slug} player={data} />
		);
	if (view === "edit") return <StartPage data={data} />;
	return <NoPageYet data={data} reload={state.reload} />;
}

/** A player without text: their card and builds, and for editors the way to write about them. */
function NoPageYet(props: { data: PlayerData; reload: () => void }) {
	const { data } = props;
	const player = data.player;
	return (
		<WikiFrame title={player.name}>
			<div class="wiki-article">
				<div class="wiki-article-flow">
					<aside class="wiki-infobox" aria-label={`About ${player.name}`}>
						<PlayerCard data={data} onChange={props.reload} />
					</aside>
					<div class="wiki-markup wiki-body wiki-lead wiki-empty">
						<EmptyText
							who={player.name}
							editHref={playerHref(player, "edit")}
						/>
					</div>
					<PlayerSections data={data} />
				</div>
			</div>
		</WikiFrame>
	);
}

/** Starts a player's page (the server makes it); the route then shows its editor. */
function StartPage(props: { data: PlayerData }) {
	const player = props.data.player;
	const [error, setError] = useState<string | null>(null);
	useEffect(() => {
		let live = true;
		void attempt(() =>
			api.api.players[":id"].page.$post({ param: { id: String(player.id) } }),
		).then((res) => {
			if (!live) return;
			if (res.ok) reloadWiki();
			else setError(res.error);
		});
		return () => {
			live = false;
		};
	}, [player.id]);
	return (
		<WikiFrame title={player.name}>
			{error ? <ErrorBox message={error} /> : <Loading />}
		</WikiFrame>
	);
}

/**
 * The top of a player's infobox: their face, name and UUID, when they were added, how many
 * features they own and built, and for moderators the Mojang refresh and deleting the player.
 * With `pageSlug`, editors can unlink the page from the player.
 */
export function PlayerCard(props: {
	data: PlayerData;
	onChange: () => void;
	pageSlug?: string;
}) {
	const { data } = props;
	const player = data.player;
	const [busy, setBusy] = useState(false);
	const owned = data.owned.length;
	const built = data.built.length;

	const act = async (
		call: () => Promise<{
			ok: boolean;
			status: number;
			json(): Promise<unknown>;
		}>,
		done: () => void,
	): Promise<void> => {
		setBusy(true);
		try {
			const res = await attempt(call);
			if (res.ok) done();
			else showNotice(res.error, "error");
		} finally {
			setBusy(false);
		}
	};

	return (
		<div class="wiki-player">
			<img
				class="wiki-player-body"
				src={playerBodyUrl(player.id)}
				alt={playerLabel(player)}
				width={300}
				height={400}
			/>
			<div class="wiki-player-head">
				<div>
					<p class="wiki-player-name">
						<PlayerName player={player} />
					</p>
					<p class="muted">
						{player.nickname
							? `Minecraft name ${player.name}`
							: "Minecraft player"}
					</p>
				</div>
			</div>
			{wikiWritable.value && (
				<NicknameEditor
					player={player}
					onSaved={() => {
						props.onChange();
						reloadWiki();
					}}
				/>
			)}
			<button
				type="button"
				class="plain wiki-player-uuid"
				title="Copy the UUID"
				onClick={() => void copyText(player.uuid, "UUID copied")}
			>
				<span class="wiki-player-uuid-label">UUID</span>
				<code>{player.uuid}</code>
			</button>
			<dl class="wiki-props">
				<dt>Builds</dt>
				<dd>
					{owned === 0 && built === 0
						? "None on the map"
						: [
								owned > 0 ? `owns ${owned}` : "",
								built > 0 ? `helped build ${built}` : "",
							]
								.filter((p) => p !== "")
								.join(", ")}
				</dd>
				<dt>Added</dt>
				<dd>{formatTime(data.addedAt)}</dd>
			</dl>
			{isModerator.value && !readOnly.value && (
				<div class="group wiki-player-tools">
					<button
						type="button"
						class="btn small"
						disabled={busy}
						title={`Fetch the name and skin from Mojang now. ${
							data.checkedAt === null
								? "Never checked yet."
								: `Last checked ${formatTime(data.checkedAt)}.`
						}`}
						onClick={() =>
							void act(
								() =>
									api.api.players[":id"].refresh.$post({
										param: { id: String(player.id) },
									}),
								props.onChange,
							)
						}
					>
						Refresh
					</button>
					<button
						type="button"
						class="btn small danger"
						disabled={busy}
						onClick={() => {
							if (!confirm(`Delete ${player.name} from the map's players?`))
								return;
							void act(
								() =>
									api.api.players[":id"].$delete({
										param: { id: String(player.id) },
									}),
								() => {
									navigate("/players");
								},
							);
						}}
					>
						Delete
					</button>
				</div>
			)}
			{props.pageSlug && wikiWritable.value && (
				<button
					type="button"
					class="plain wiki-player-unlink"
					disabled={busy}
					onClick={() => {
						if (
							!confirm(
								`This page will no longer be ${player.name}'s page. Continue?`,
							)
						)
							return;
						void act(
							() =>
								api.api.players[":id"].$patch({
									param: { id: String(player.id) },
									json: { page: null },
								}),
							reloadWiki,
						);
					}}
				>
					Not about this player?
				</button>
			)}
		</div>
	);
}

/**
 * The nickname of a player, for editors: QuickText colours and gradients, with how it will look.
 * Closed, it is a small "Set nickname" / "Change nickname" button.
 */
function NicknameEditor(props: {
	player: { id: number; name: string; nickname?: string | null };
	onSaved: () => void;
}) {
	const { player } = props;
	const [open, setOpen] = useState(false);
	const [text, setText] = useState(player.nickname ?? "");
	const [busy, setBusy] = useState(false);
	const problem = text.trim() === "" ? null : nicknameError(text.trim());
	const save = async (value: string | null) => {
		setBusy(true);
		const res = await attempt(() =>
			api.api.players[":id"].$patch({
				param: { id: String(player.id) },
				json: { nickname: value },
			}),
		);
		setBusy(false);
		if (!res.ok) {
			showNotice(res.error, "error");
			return;
		}
		setOpen(false);
		props.onSaved();
	};
	if (!open)
		return (
			<button
				type="button"
				class="plain wiki-player-unlink"
				onClick={() => {
					setText(player.nickname ?? "");
					setOpen(true);
				}}
			>
				{player.nickname ? "Change nickname" : "Set a nickname"}
			</button>
		);
	return (
		<form
			class="wiki-nickname"
			onSubmit={(e) => {
				e.preventDefault();
				if (!problem) void save(text.trim() || null);
			}}
		>
			<label class="label" for={`nick-${player.id}`}>
				Nickname
			</label>
			<input
				id={`nick-${player.id}`}
				type="text"
				value={text}
				maxLength={MAX_NICKNAME_SOURCE}
				placeholder="<gradient #ff5555 #ffaa00>Nickname</gradient>"
				autocomplete="off"
				spellcheck={false}
				onInput={(e) => setText(e.currentTarget.value)}
			/>
			<p class="hint">
				Colours as on the server: <code>{"<red>"}</code>,{" "}
				<code>{"<color #33ccff>"}</code>, <code>{"<gradient red gold>"}</code>,{" "}
				<code>{"<rainbow>"}</code>; close with <code>{"</red>"}</code> or{" "}
				<code>{"</>"}</code>. Emoji are fine.
			</p>
			{text.trim() !== "" && (
				<p class="wiki-nickname-preview">
					{problem ? (
						<span class="error-text">{problem}</span>
					) : (
						<PlayerName player={{ name: player.name, nickname: text.trim() }} />
					)}
				</p>
			)}
			<div class="group">
				<button
					type="submit"
					class="btn small primary"
					disabled={busy || problem !== null}
				>
					Save
				</button>
				{player.nickname && (
					<button
						type="button"
						class="btn small"
						disabled={busy}
						onClick={() => void save(null)}
					>
						Remove
					</button>
				)}
				<button type="button" class="btn small" onClick={() => setOpen(false)}>
					Cancel
				</button>
			</div>
		</form>
	);
}

/** Below a player's text: what they built, and the changes of owner that involved them. */
export function PlayerSections(props: { data: PlayerData }) {
	const { data } = props;
	const player = data.player;
	const names = new Map(
		Object.entries(data.players).map(([id, p]) => [Number(id), p]),
	);
	const features = new Map(
		[...data.owned, ...data.built].map((f) => [f.id, f]),
	);
	const who = (id: number | null) => {
		const p = id === null ? undefined : names.get(id);
		return p ? (
			<a class="player-name" href={playerPageUrl(p)}>
				<PlayerHead player={p} size={16} />
				<PlayerName player={p} class="player-label" />
			</a>
		) : (
			<em>nobody</em>
		);
	};
	return (
		<div class="wiki-player-sections">
			<section aria-labelledby="player-builds">
				<h2 id="player-builds" class="wiki-generated-title">
					Builds
				</h2>
				<PlayerFeatures
					playerId={player.id}
					owned={data.owned}
					built={data.built}
					players={names}
				/>
			</section>
			{data.ownership.length > 0 && (
				<section aria-labelledby="player-owners">
					<h2 id="player-owners" class="wiki-generated-title">
						Changes of owner
					</h2>
					<ul class="player-changes">
						{data.ownership.map((o) => {
							const feature = features.get(o.featureId);
							const name = o.featureName || "unnamed";
							return (
								<li key={o.revisionId}>
									<div>
										{feature ? (
											<a href={featureMapUrl(feature)}>{name}</a>
										) : (
											name
										)}
										: {who(o.from)} → {who(o.to)}
									</div>
									<div class="muted">
										{o.by} · {formatTime(o.at)}
									</div>
								</li>
							);
						})}
					</ul>
				</section>
			)}
		</div>
	);
}

const ROLE_NAMES: Record<PlayerFeatureRole, string> = {
	all: "All",
	owned: "Owned",
	built: "Built",
};

/** The features a player owns or built, searchable, in groups by layer. */
function PlayerFeatures(props: {
	playerId: number;
	owned: PlayerFeature[];
	built: PlayerFeature[];
	players: ReadonlyMap<number, Player>;
}) {
	const [text, setText] = useState("");
	const [role, setRole] = useState<PlayerFeatureRole>("all");
	const [collapsed, setCollapsed] = useState<ReadonlySet<number>>(new Set());
	const dimensions = currentMap.value?.dimensions ?? [];
	const dimensionName = (slug: string) =>
		dimensions.find((d) => d.slug === slug)?.name ?? slug;
	const query = text.trim();
	const groups = groupPlayerFeatures({
		playerId: props.playerId,
		owned: props.owned,
		built: props.built,
		players: props.players,
		query,
		role,
		dimensionName,
	});
	const total = new Set([...props.owned, ...props.built].map((f) => f.id)).size;
	const toggle = (id: number) =>
		setCollapsed((c) => {
			const next = new Set(c);
			if (!next.delete(id)) next.add(id);
			return next;
		});

	if (total === 0)
		return (
			<Empty>
				Doesn't own and hasn't helped build any features you can see.
			</Empty>
		);
	return (
		<>
			{total > 6 && (
				<div class="toolbar players-tools">
					<input
						type="search"
						value={text}
						placeholder="Search the builds"
						aria-label="Search the builds"
						autocomplete="off"
						spellcheck={false}
						onInput={(e) => setText(e.currentTarget.value)}
						onKeyDown={(e) => {
							if (e.key === "Escape" && text) {
								e.stopPropagation();
								setText("");
							}
						}}
					/>
					<Segmented
						small
						label="Show"
						value={role}
						options={["all", "owned", "built"] as const}
						names={ROLE_NAMES}
						onChange={setRole}
					/>
				</div>
			)}
			{groups.length === 0 && (
				<Empty>
					{query
						? `No ${role === "all" ? "" : `${role} `}features match “${query}”.`
						: role === "owned"
							? "Doesn't own any features you can see."
							: "Hasn't helped build any features you can see."}
				</Empty>
			)}
			<ul class="layers">
				{groups.map((g) => {
					const layerDye = g.layerColor as Dye;
					// Searching opens every layer with a match.
					const open = query !== "" || !collapsed.has(g.layerId);
					return (
						<li key={g.layerId} class={`layer ${open ? "open" : ""}`}>
							<div class="layer-head">
								<Banner dye={layerDye} />
								<button
									type="button"
									class="plain layer-name"
									aria-expanded={open}
									onClick={() => toggle(g.layerId)}
								>
									<span class="layer-title">{g.layerName}</span>
									<span class="badge">{dimensionName(g.dimension)}</span>
									<span class="player-layer-counts">
										{g.owned > 0 && <Count>{g.owned} owned</Count>}
										{g.built > 0 && <Count>{g.built} built</Count>}
									</span>
									<span class="chevron" aria-hidden="true">
										{open ? "▼" : "▶"}
									</span>
								</button>
							</div>
							{open && (
								<div class="layer-body">
									<ul class="features">
										{g.features.map((f) => (
											<li key={f.id}>
												<a class="feature-link" href={featureMapUrl(f)}>
													<Banner dye={(f.color ?? layerDye) as Dye} />
													<span class="type">{TYPE_LABEL[f.type]}</span>
													<span class="feature-name">
														{f.name || <em>unnamed</em>}
													</span>
													{f.owns && <Badge>owner</Badge>}
													{f.built && <Badge>builder</Badge>}
												</a>
												{f.others.length > 0 && (
													<span class="player-feature-others">
														{f.others.map((o) => (
															<a
																key={`${o.role}:${o.player.id}`}
																href={playerPageUrl(o.player)}
															>
																<PlayerHead
																	player={o.player}
																	size={18}
																	title={`${o.role === "owner" ? "Owner" : "Builder"}: ${playerLabel(o.player)}`}
																/>
															</a>
														))}
													</span>
												)}
											</li>
										))}
									</ul>
								</div>
							)}
						</li>
					);
				})}
			</ul>
		</>
	);
}
