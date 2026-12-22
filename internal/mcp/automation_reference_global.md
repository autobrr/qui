
## Global rules

A Global rule belongs to no instance and runs on the active instances in its `instanceSelection`. By default this includes all current and future instances. An excluded instance skips the rule entirely, including full-mode tag removal. In JSON, a Global rule has no `instanceId`. `list_automations`, `save_automation`, `preview_automation` and `dry_run_automation` take `global` for a Global rule.

- An instance rule beats a Global rule for every action. Where the first match wins (`move`, and which delete rule claims a torrent), the Global rules come after the rules of the instance. For every other action the Global rules come first, so the value of the instance rule stays. A delete by any rule still wins over every other action.
- A Global rule cannot use `exportToInstance` or `transferToInstance`, because both name one instance. qui refuses to save a Global rule with one of them enabled.
- A Global rule has one value for each path and setting on every instance.
- A Global rule saves when a field needs something that an instance lacks: a newer qBittorrent, local filesystem access, a delete with `includeHardlinks`, or a free space source that reads a path or an allowance. On that instance, each run skips the rule and writes a skip line with the reason. `willNotRunOn` in the answer of `list_automations` names these instances.
- Preview and Dry run of a Global rule run on the included instance that you give.
- What a Global rule did shows in the Recent Activity of the instance where it acted.
