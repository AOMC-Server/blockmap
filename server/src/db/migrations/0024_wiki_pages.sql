CREATE TABLE `page_current` (
	`page_id` integer PRIMARY KEY NOT NULL,
	`revision_id` integer NOT NULL,
	`title` text NOT NULL,
	`slug` text NOT NULL,
	`slug_key` text NOT NULL,
	`summary` text NOT NULL,
	`properties` text NOT NULL,
	`author_id` text NOT NULL,
	`created_by` text NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`page_id`) REFERENCES `pages`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`author_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `page_current_live_slug` ON `page_current` (`slug_key`) WHERE `deleted` = 0;--> statement-breakpoint
CREATE INDEX `page_current_slug` ON `page_current` (`slug_key`);--> statement-breakpoint
CREATE INDEX `page_current_updated` ON `page_current` (`updated_at`);--> statement-breakpoint
CREATE TABLE `page_links` (
	`from_page_id` integer NOT NULL,
	`to_slug_key` text NOT NULL,
	`to_slug` text NOT NULL,
	`to_section` text,
	FOREIGN KEY (`from_page_id`) REFERENCES `pages`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `page_links_to` ON `page_links` (`to_slug_key`);--> statement-breakpoint
CREATE INDEX `page_links_from` ON `page_links` (`from_page_id`);--> statement-breakpoint
CREATE TABLE `page_properties` (
	`page_id` integer NOT NULL,
	`key` text NOT NULL,
	`value` text NOT NULL,
	`value_key` text NOT NULL,
	FOREIGN KEY (`page_id`) REFERENCES `pages`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `page_properties_value` ON `page_properties` (`key`,`value_key`);--> statement-breakpoint
CREATE INDEX `page_properties_page` ON `page_properties` (`page_id`);--> statement-breakpoint
CREATE TABLE `page_redirects` (
	`slug_key` text PRIMARY KEY NOT NULL,
	`slug` text NOT NULL,
	`page_id` integer NOT NULL,
	FOREIGN KEY (`page_id`) REFERENCES `pages`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `page_redirects_page` ON `page_redirects` (`page_id`);--> statement-breakpoint
CREATE TABLE `page_revisions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`page_id` integer NOT NULL,
	`author_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`deleted` integer DEFAULT false NOT NULL,
	`title` text NOT NULL,
	`body` text NOT NULL,
	`comment` text DEFAULT '' NOT NULL,
	FOREIGN KEY (`page_id`) REFERENCES `pages`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`author_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `page_revisions_page` ON `page_revisions` (`page_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `page_revisions_author` ON `page_revisions` (`author_id`);--> statement-breakpoint
CREATE TABLE `pages` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `feature_revisions` ADD `page_id` integer REFERENCES pages(id);--> statement-breakpoint
ALTER TABLE `feature_revisions` ADD `page_section` text;--> statement-breakpoint
CREATE INDEX `feature_revisions_page` ON `feature_revisions` (`page_id`);--> statement-breakpoint
ALTER TABLE `layers` ADD `page_id` integer REFERENCES pages(id);--> statement-breakpoint
ALTER TABLE `layers` ADD `page_section` text;--> statement-breakpoint
ALTER TABLE `map_info` ADD `home_page_id` integer REFERENCES pages(id);--> statement-breakpoint
ALTER TABLE `players` ADD `page_id` integer REFERENCES pages(id);--> statement-breakpoint
ALTER TABLE `players` ADD `page_section` text;--> statement-breakpoint
-- Full-text index of the live pages, one row per page with the page id as its rowid. Not known to
-- drizzle-kit, so it is written by hand; rebuildPageIndex fills it again.
CREATE VIRTUAL TABLE `page_search` USING fts5(`title`, `text`, tokenize = 'unicode61 remove_diacritics 2');
