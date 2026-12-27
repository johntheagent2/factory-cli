---
name: init
description: Set up a Feature of the factory - make its Feature folder with a clone of each repo, confirm each repo's commands with the user and prove them on the main branch.
argument-hint: <name> <repo path or URL>...
disable-model-invocation: true
---

# Set up a Feature

The script does the work. Every call of it here looks like this:

```
node "${CLAUDE_PLUGIN_ROOT}/src/factory.ts" <command> ...
```

When it refuses, it says why and what to do instead. Tell the user, and do not work around it.

To change the commands of a Feature that is already set up, work from inside its folder, start at step 2 and stop after step 5.

## 1. Make the Feature folder

Arguments: $ARGUMENTS

You need a name for the Feature (letters, digits, `-`, `_`) and the repos, each as the path of a checkout or as a URL. Ask for what is missing. Then run:

```
init <name> <repo>...
```

The folder is made in the current folder. Add `--in <folder>` when the user wants it elsewhere. Done when the script has printed the Feature folder. From here on, run everything inside it.

## 2. Propose the commands

Read each clone in the Feature folder: its manifests and lock files (at any depth, not only at the root), its CI configuration, its README and its `CLAUDE.md` or `AGENTS.md`. For each repo work out:

- **install**: fetches the dependencies without changing tracked files, such as `npm ci` rather than `npm install`. It can be empty.
- **typecheck**: it can be empty.
- **test**: the whole suite. A repo that may change needs one.
- **git network access**: whether these commands make git reach a remote, such as for dependencies that are git URLs or submodules.

The commands run from the root of the clone, in `cmd.exe`, so write them for it, with `cd <folder> && ...` when the manifest is deeper down.

Done when every repo has a proposal and you can say which file each command came from.

## 3. Have the user confirm

For each repo, show the proposal and ask, with your recommendation:

- may the Feature change it, or is it only for reading?
- are these the install, typecheck and test commands?
- do they need git's network access?

Done when the user has answered for every repo. Record only what they confirmed.

## 4. Record

Once for each repo:

```
confirm-repo <name> (--change | --read-only) (--git-network | --no-git-network) --install="..." --typecheck="..." --test="..."
```

Leave out a command the repo does not have. Every call replaces all that was recorded for the repo, so always give all of it.

## 5. Prove

```
prove
```

For each repo with recorded commands it fetches the remote, fast-forwards the clone's main branch (the integration branch moves with it) and runs the commands there, which can take long, so run it in the background or with a long timeout. Done when it says that nothing stands in the way of the Build.

When a command fails, show the user its output. Agree on a corrected command, then repeat steps 4 and 5. When the code on the main branch is what is broken, say so; do not edit anything in the clones. Once it is fixed on the remote, run `prove` again.

When it refuses a repo (the remote cannot be fetched, or the clone has commits or changes of its own), show the user the reason and what it says to do. Do not run a command that drops work before they agree.

## 6. Open the Feature's tab

```
open
```

It opens a Herdr tab in the Feature folder, with Claude Code and this plugin, under the settings that have the user asked for each of their decisions. The user goes on there, so end by telling them that. When it refuses, pass on how to start it by hand.
