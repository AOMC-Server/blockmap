import type { ComponentChildren } from "preact";
import type { MarkupContext } from "./context";
import { classifyLink } from "./links";
import { isModifiedClick, navigate } from "./navigation";

/**
 * A link to somewhere in the app (a page, a map view, a player). A click goes to the surroundings'
 * `onInternalLink` first, as a link in the text does, and otherwise navigates.
 */
export function AppLink(props: {
	href: string;
	context?: MarkupContext;
	class?: string;
	title?: string;
	children: ComponentChildren;
}) {
	const { href, context } = props;
	const target = classifyLink(href, context?.origin ?? location.origin);
	if (target.kind === "external" || target.kind === "invalid")
		return (
			<a href={href} class={props.class} title={props.title}>
				{props.children}
			</a>
		);
	return (
		<a
			href={href}
			class={props.class}
			title={props.title}
			onClick={(e) => {
				if (e.defaultPrevented || isModifiedClick(e)) return;
				if (context?.onInternalLink?.(target, e, { missing: false }) === true) {
					e.preventDefault();
					return;
				}
				e.preventDefault();
				navigate(href);
			}}
		>
			{props.children}
		</a>
	);
}
