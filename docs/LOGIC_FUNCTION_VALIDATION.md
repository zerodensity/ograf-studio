# Logic Function data validation

[Back to overview](../README.md) · [Using Studio](USER_GUIDE.md) · [AI authoring](AI_AUTHORING.md)

A Logic Function can refuse data before the graphic shows it. A refused `load` or `updateAction`
answers with a non-2xx status and a reason, instead of reporting success while the picture keeps
stale or sample content.

## Why

Layouts have limits that the data schema cannot express: a name that cannot fit its plate, a
number that overflows its column, a set of values that contradict each other. Without a way to say
so, the graphic either renders a broken layout or silently keeps the previous (or the authored
sample) content, and the operator's playout system still sees `200`. Every template author gets
honest operator feedback, no stale or sample content on air, and no change for existing templates.

## Authoring

A Function opts in with `validate: true`. The source then receives `ctx.event.type === 'validate'`
with `ctx.data` holding the candidate values of its mapped inputs and `ctx.state` a copy of its
current state. It returns `{ reject: 'reason' }` to refuse, or anything else to accept.

```json
{
  "type": "javascript",
  "version": 1,
  "id": "fit",
  "name": "Fit",
  "enabled": true,
  "validate": true,
  "source": "(ctx) => ctx.event.type === 'validate' && String(ctx.data.title).length > 24 ? { reject: 'title is longer than 24 characters' } : {}",
  "inputs": { "title": "<field id>" },
  "outputs": {},
  "actions": []
}
```

Send it with `set_logic_functions`, or tick **Validate data** in the Functions panel.

## Behavior

- `updateAction` validates the data merged over what is current, before anything is applied. A
  refusal answers `{ statusCode: 422, statusMessage: reason }`; the previous frame stays and
  nothing is merged, so later partial updates are checked against the data that is actually shown.
- `load` validates the defaults merged with the loaded data. A refusal answers `422`, the graphic
  finishes loading but renders fully transparent, and `playAction` refuses to go IN (also `422`).
  Out and Clear still work. The first update that validates lifts the block.
- Validation runs on the Function's ordinary queue, commits no state, data, actions or media, and
  ignores everything in the result except `reject`. A Function that throws or times out while
  validating is disabled like any other and the data is accepted.
- Functions that do not declare `validate` are never called with a `validate` event, and a graphic
  without any such Function takes exactly the same code path as before. Coordinated sets cannot
  contain Functions, so they are unaffected.
