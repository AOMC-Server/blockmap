ALTER TABLE `page_revisions` ADD `import_source` text;--> statement-breakpoint
CREATE INDEX `page_revisions_import` ON `page_revisions` (`import_source`);--> statement-breakpoint
UPDATE `page_revisions` SET `import_source` = 'miraheze:' || substr(`author_id`, 10, instr(substr(`author_id`, 10), ':') - 1) WHERE `author_id` LIKE 'miraheze:%:%' AND `import_source` IS NULL;
