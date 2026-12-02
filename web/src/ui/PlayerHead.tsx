import { parseQuickText, quickTextPlain } from "@blockmap/shared/quicktext";
import { useMemo } from "preact/hooks";
import { lookupHeadUrl, playerHeadUrl, playerPageUrl } from "../players";

type Named = { name: string; nickname?: string | null; uuid?: string };

/** How a player is called in words: their nickname, with their account name after it. */
export function playerLabel(player: Named): string {
	if (!player.nickname) return player.name;
	const nick = quickTextPlain(player.nickname).trim();
	return nick && nick !== player.name
		? `${nick} (${player.name})`
		: player.name;
}

/**
 * A player's name as it is shown: their nickname in its colours when they have one (the account
 * name is its tooltip), else the account name.
 */
export function PlayerName(props: { player: Named; class?: string }) {
	const { player } = props;
	const runs = useMemo(
		() => (player.nickname ? parseQuickText(player.nickname) : null),
		[player.nickname],
	);
	if (!runs || runs.every((r) => r.text.trim() === ""))
		return <span class={props.class}>{player.name}</span>;
	return (
		<span
			class={props.class ? `player-nick ${props.class}` : "player-nick"}
			title={player.name}
		>
			{runs.map((r, i) =>
				r.color ? (
					<span key={i} style={{ color: r.color }}>
						{r.text}
					</span>
				) : (
					r.text
				),
			)}
		</span>
	);
}

/** The face of a player (an 8x8 picture, scaled up without smoothing). */
export function PlayerHead(props: {
	player: { id: number } & Named;
	size?: number;
	/** The tooltip; default: the player's name. */
	title?: string;
}) {
	const size = props.size ?? 20;
	const label = playerLabel(props.player);
	return (
		<img
			class="player-head"
			src={playerHeadUrl(props.player.id)}
			alt={label}
			title={props.title ?? label}
			width={size}
			height={size}
		/>
	);
}

/** The face of a Minecraft account the map does not have yet. */
export function LookupHead(props: {
	uuid: string;
	name: string;
	size?: number;
}) {
	const size = props.size ?? 20;
	return (
		<img
			class="player-head"
			src={lookupHeadUrl(props.uuid)}
			alt={props.name}
			title={props.name}
			width={size}
			height={size}
		/>
	);
}

/** A player's head and name, as a link to their page. */
export function PlayerLink(props: {
	player: { id: number } & Named;
	size?: number;
	newTab?: boolean;
}) {
	return (
		<a
			class="player-link"
			href={playerPageUrl(props.player)}
			target={props.newTab ? "_blank" : undefined}
			rel={props.newTab ? "noopener" : undefined}
		>
			<PlayerHead player={props.player} size={props.size} />
			<PlayerName player={props.player} class="player-link-name" />
		</a>
	);
}
