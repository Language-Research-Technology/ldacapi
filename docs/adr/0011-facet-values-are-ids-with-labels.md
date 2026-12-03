# Facet values are IDs with labels

## Context

Collection, Licence, Language, Communication Mode, Linguistic Genre and Annotation Type link to entities. Their ids (`arcp://name,…`, licence URLs, Glottolog, AUSTLANG and LDaC vocabulary IRIs) mean nothing to a reader, and their names don't identify them: two entities may share a name, and a filter on a name finds nothing when the index holds ids.

arocapi's labelled fields store a value with a label, return both on each facet value, filter on the value, and match the label in search.

Crates also define entities only locally, under a crate-local id such as `#english`. That id means nothing outside its crate, and each crate that defines `#english` has its own.

## Decision

These six facets are labelled fields, indexed when the entity is:

- A linked entity whose `@id` is an absolute IRI is its `@id` as the value and its `name` as the label. A Collection's name comes from the top collection's own crate.
- A named crate-local entity (`#…` or another relative id) is its name as the value and the label. Two crates' `#english` named "English" are one "English" value.
- A nameless crate-local entity is its id resolved under the crate root's id as the value (`arcp://name,crate/#lang1`), labelled with its crate-local id (`#lang1`). Two crates' nameless `#lang1` are two values.
- A plain string is itself as the value and the label.
- A licence follows the same rules. Its label is the licence entity's `name` in the crate; a nameless default licence, described or not, is labelled `DEFAULT_LICENSE_NAME`, which is required when `DEFAULT_LICENSE` is set.

Every value is stored with a label, as arocapi requires one. A response drops a facet value's label when it equals the value (crate-works/arocapi#164); a client shows `label ?? name` and filters on `name`.

Oni's aggregates stay lists of strings: an entity's communication modes are its Communication Mode facet values, since Oni filters on them, and its languages are names, since Oni only shows them.

## Consequences

- Clients show names and filter by id, and a filter on an absolute IRI is unambiguous.
- Labels are stored when an entity is indexed. A top collection renamed in its own crate keeps its old name in the crates under it until they are reindexed, as their `rootCollection` already does.
- Crate-local entities merge by name: two different languages that crates name the same are one value, and one language named differently by two crates is two. Nameless ones never merge across crates.
- A label longer than the index holds (8191 characters) is cut short, and a longer value is left out.
- Changing a field to labelled changes the search index's mapping, so the index is rebuilt to adopt it.
