import { type BackLink, Page as BasePage } from "@aomc-server/block-ui";
import { canManage } from "@blockmap/shared/roles";
import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { loadPageData } from "../controller";
import { setMaintenance } from "../sharing";
import { currentMap } from "../state";

/** Loads what a standalone page needs on mount; `retry` tries again after a failure. */
export function usePageLoad() {
	// With the map already loaded (this page opened over it), the page shows at once while the
	// details are fetched again in the background.
	const [status, setStatus] = useState<"loading" | "ready" | "failed">(
		currentMap.peek() ? "ready" : "loading",
	);
	const load = () => {
		const had = currentMap.peek() !== null;
		if (!had) setStatus("loading");
		void loadPageData().then((ok) => setStatus(ok || had ? "ready" : "failed"));
	};
	useEffect(load, []);
	return { status, retry: load };
}

/** Shown when a page could not reach the server. */
export function LoadFailed(props: { retry: () => void }) {
	return (
		<>
			<p class="error-text">
				Could not reach the server. Check your connection and try again.
			</p>
			<button type="button" class="btn" onClick={props.retry}>
				Retry
			</button>
		</>
	);
}

/** Shown at the top of every page while the map is in maintenance. */
function MaintenanceNotice() {
	const detail = currentMap.value;
	const [busy, setBusy] = useState(false);
	if (!detail?.map.maintenance) return null;
	const owner = canManage(detail.role);
	return (
		<div class="maintenance-notice" role="status">
			<p>
				{owner
					? "Maintenance mode is active. The map is read-only for everyone except owners."
					: "Maintenance mode is active. The map is temporarily read-only."}
			</p>
			{owner && (
				<button
					type="button"
					class="btn small"
					disabled={busy}
					onClick={async () => {
						setBusy(true);
						try {
							await setMaintenance(false);
						} finally {
							setBusy(false);
						}
					}}
				>
					Turn off
				</button>
			)}
		</div>
	);
}

/**
 * Layout of the standalone pages (/settings, /manage, /stats): a title bar with a way back, and the content.
 * `wide` gives wide tables and charts more room than the reading-width column.
 */
export function Page(props: {
	title: string;
	wide?: boolean;
	/** Buttons at the end of the title bar. */
	actions?: ComponentChildren;
	/** The way back in the title bar: to the map unless said otherwise. */
	back?: BackLink;
	children: ComponentChildren;
}) {
	return (
		<BasePage
			title={props.title}
			class={props.wide ? "page-wide" : undefined}
			back={props.back ?? { href: "/", label: "Map" }}
			actions={props.actions}
			banner={<MaintenanceNotice />}
		>
			{props.children}
		</BasePage>
	);
}
