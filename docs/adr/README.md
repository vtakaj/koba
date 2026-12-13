# Architecture decision records

日本語の要約：kobaの決定とその理由を残す場所。形式はGoogle CloudのArchitecture Centerが示すADRの構成に合わせる。誰が決めるか、関門が何を通すかを変える決定と、また提案されそうな案を退けた決定だけを書く。それ以外は`CHANGELOG.md`の1行で足りる。

A record says what was decided, why, and what else was on the table. It is written when the decision is made and is not rewritten afterwards: a later decision that changes it gets its own record, and the old one is marked `superseded by NNNN`.

## When to write one

Write a record when a decision does one of these.

- It changes who decides something (the owner, the factory, the remote)
- It changes what a gate lets through, or what a hook denies
- It turns down an alternative that is likely to be proposed again

Everything else is a line in `CHANGELOG.md`. A fix with one obvious way to do it is not a decision.

When `/koba:retro` adopts or rejects a proposal that meets one of the three, it writes the record in the same change. The CHANGELOG line then points at the record instead of repeating the reasons.

## Format

The outline follows the one Google Cloud's Architecture Center gives for architecture decision records. That page describes an example outline, not a fixed template; the headings here are its parts, in its order.

1. Authors and the team
2. Context and problem
3. Requirements (functional and non-functional)
4. Critical user journeys affected
5. Options considered
6. Decision and reasons
7. Date

Copy [`_template.md`](_template.md). Keep a record to one page.

## Rules

- File name: `NNNN-short-name.md`, numbered in order
- Status, in the first lines: `proposed`, `accepted`, `rejected`, or `superseded by NNNN`. The owner accepts a record by merging the pull request that adds it
- Authors are named by role (the owner, the operating agent), not by personal name: the repository may be public
- Written in English, with a one-paragraph Japanese summary at the top
- Name the records (their IDs: issues labeled `koba-record` in the app, `.koba/log/` files before v0.11.0) and numbers the decision rests on. A decision with no evidence says so
- Decisions made before 2026-12-12 are not written up after the fact. Their history is `CHANGELOG.md`

## Scope

These are koba's own decisions. An app keeps its decisions in its own repository, in whatever form it already uses; koba does not place a template for them.

## Source

- [Architecture decision records overview](https://docs.cloud.google.com/architecture/architecture-decision-records) (Google Cloud Architecture Center)
