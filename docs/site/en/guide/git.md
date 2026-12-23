---
title: Keep API Collections in Git
description: Save an API collection as one file, review the diff and commit it. Environment values and secrets stay out of the shared file.
---

# Git Integration

Free Rider provides a workflow for managing collection files together with a local Git repository.

## Create a repository in a new folder

Choose **Create repository** in the Git view to create a folder and a local repository together.

1. Select the parent directory using **Choose parent folder**.
2. Enter the new folder name in **New folder name** and check the full path preview.
3. Click **Create**, or press Enter while editing an input.

For example, parent `/Users/me/Projects` and folder name `my-api` create `/Users/me/Projects/my-api` with an empty `main` branch. The new repository is immediately connected to the current collection's Git view.

Existing files, folders and symlinks are never overwritten. Folder names cannot contain path separators, traversal components or operating-system reserved names. Unicode names and spaces within the name are supported.

Creating a repository does not save a collection or make a commit. Continue with **Save collection to repository** → **Review changes and commit**. Missing Git or permission errors leave the previous connection intact. If initialization fails after files were created, the non-empty directory is preserved to avoid deleting user files.

This creates a local repository only, not a hosted GitHub repository or a remote Push / Pull connection.

## Optional commit after synchronization

After OpenAPI changes are actually applied to a collection with a connected Git repository, Free Rider asks whether to commit the result. Both URL and local-spec synchronization use this flow. Preview-only operations, unchanged results, and failed workspace saves do not trigger the offer.

The dialog shows the repository, branch, change counts, and an editable commit message. **Save and commit** exports the shareable collection and commits only `open-api.collection.json`. **Skip**, or Escape, preserves the applied sync without running the unapproved Git save/commit. Enter in the message input does not automatically approve a commit.

When a `baseUrl` registration dialog is needed, it finishes first; either confirming or canceling it proceeds to the commit offer. Connections belonging to other collections do not trigger a prompt.

::: warning The whole saved collection is committed
This can include earlier uncommitted collection changes, not just the synchronization changes. Environment values are excluded, and secrets typed directly into requests are blanked according to the [sharing rules](#values-excluded-from-shared-files). Other staged files are preserved and no remote push is performed.
:::

If the saved file matches HEAD, no empty commit is created. A commit failure never rolls back the applied workspace synchronization. The dialog preserves the message and allows retry; any collection file already saved or staged remains intact. If the connected repository or branch changed after the prompt, refresh the Git view and commit there instead.

## Basic flow

1. Select a local Git repository with **Open repository folder**.
2. Click **Save collection to repository**, then **Save** in the dialog. Unsaved request changes are saved first.
3. Click **Review changes and commit** to see what changed.
4. Edit the commit message in the same dialog and click **Commit**.

The connection survives an app restart. If the folder was moved or deleted, the Git view shows the reason and you can reconnect with **Open repository folder**. The connection is stored only on this computer and is never written to the shared file.

Free Rider Git operations only commit `open-api.collection.json`. Other files already staged in the repository are not included.

Recent collection commits are also visible in the UI.

## Commit only what you reviewed

A commit is allowed only when `open-api.collection.json` still matches what the **Review changes and commit** dialog showed. If the collection file, current branch, or HEAD changes after the dialog opens, Free Rider stops the commit and asks you to review the changes again. The same rule applies when another Git client or CLI modifies the repository.

In that case, close the dialog and click **Review changes and commit** again to see the latest changes. **Refresh** only rereads the branch and file status; it does not change the collection file.

Collection saves are written to a temporary file inside the same repository and then atomically renamed over the destination. This avoids leaving a partially written `open-api.collection.json` if a save is interrupted, and symlink targets are still rejected instead of being overwritten.

## Push and Pull

Free Rider focuses on local diff and commit operations. Use your existing Git client or CLI for remote Push / Pull.

## Values excluded from shared files

The following values are not included in collaboration-oriented collection files:

- Actual Environment values
- Local file paths
- Restore backups
- Secrets typed directly into Auth, Headers, Params, Vars, or Form on a request, folder, or collection

Secrets are found by name, such as `Authorization`, `Cookie`, `password`, `token`, or `api_key`, and blanked. Headers and conditions in Mock rules are checked the same way. Values written as variables, such as <code v-pre>{{TOKEN}}</code>, are kept. The dialog lists what will be blanked before anything is saved, and the values in the app do not change. To share the values too, select **Include secret values as they are**.

::: danger Secrets that are not detected
Values written directly in URLs, Bodies, Interceptor code, or Mock response bodies are included in the collection file as they are. For shared requests, use variables such as <code v-pre>{{TOKEN}}</code> and keep actual values in an Environment.
:::
