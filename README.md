# Prompt Clipboard

Add, edit, search, favorite, and copy prompts from the Orca sidebar. Prompts are stored in the plugin's own local storage.

The icon below the search box switches between card and list views; hover to see the name. The language menu offers English or Chinese. On first launch the plugin follows the system language and falls back to English when a translation is missing. It remembers the language and view you pick.

- Native Chat: choose Copy, then paste into the Chat input.
- Fill current agent fills the currently selected idle Codex, Claude, or Antigravity terminal. Choose an agent lists idle terminals for those three agents across workspaces and hosts, local and paired. Both options only fill a draft for you to review and submit.
- When Orca's terminal layout has multiple split groups, use Choose an agent to select the target explicitly.
- On a paired remote host, Orca cannot report which terminal tab is in front (its layout always points at the first tab). Fill current agent then only considers idle agents in the current workspace: it fills directly when there is exactly one, and with several it lists just those so you can choose. The success message names the terminal that was filled.
- Other terminal agents, running agents, and prompts containing terminal control characters can be copied and pasted.

Requires Orca 1.4.293 or later. During install, Orca lists the sidebar, plugin storage, and workspace read permissions; review and approve them to enable the plugin.

```sh
orca plugin install hygeia1992/orca-prompt-clipboard@v0.5.3
```

For local development, use these commands to check and load the plugin folder.

```sh
orca plugin validate . --json
orca plugin test . --json
orca plugin check . --json
orca plugin dev load . --json
orca plugin open local.prompt-clipboard --panel prompt-clipboard --json
```
