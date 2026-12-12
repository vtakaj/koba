# Design docs

日本語の要約：作る前に、何をどう作るかを書く場所。構成は「Design Docs at Google」（Googleの技術者による紹介記事で、Google公式のテンプレートではない）に合わせる。部品が複数あり、どれを選ぶかに理由が要る変更だけを書く。

A design doc is written before a larger change is built, so that the trade-offs are argued once, on paper. It is not kept in step with the code afterwards: the code and the README say what koba does now, and the doc says why it was built that way.

## When to write one

When a change has several parts that depend on each other, or a choice between designs that someone would otherwise have to guess at from the diff. A change that fits in one CHANGELOG entry does not need one.

A design doc explains how something is built. The decision that it should be built, when it changes who decides or what a gate lets through, is an [ADR](../adr/README.md); the two point at each other.

## Format

The sections follow "Design Docs at Google". That article is one engineer's description of the practice, not an official Google template.

1. Context and scope
2. Goals and non-goals
3. The design (an overview first, then the parts; the trade-offs, not the code)
4. Alternatives considered
5. Cross-cutting concerns (security, privacy, what it costs to run)

Copy [`_template.md`](_template.md). Aim for a few pages; a short one is better than a complete one.

## Rules

- File name: `NNNN-short-name.md`, numbered in order
- Status, in the first lines: `draft`, `accepted`, `built in vX.Y.Z`, or `dropped`
- Written in English, with a one-paragraph Japanese summary at the top
- Authors by role, not by personal name

## Source

- [Design Docs at Google](https://www.industrialempathy.com/posts/design-docs-at-google/) (Malte Ubl)
