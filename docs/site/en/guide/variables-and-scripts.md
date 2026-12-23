---
title: Environment Variables and Scripts for API Requests
description: Keep separate values for dev, staging and prod, link a .env file, and run scripts before a request or after a response.
---

# Environments and Vars

Free Rider separates values that change by execution environment from values that change during a run.

## Environment vs. Vars

| Type | Purpose | Script API |
| --- | --- | --- |
| Environment | Read-only values that vary across dev / staging / prod | `ctx.env.get("KEY")` |
| Vars | Collection, folder, request-scoped values and values captured at runtime | `ctx.vars.get/set/delete("KEY")` |

Use them in requests like this:

```text
{{BASE_URL}}/v1/users/{{userId}}
```

Variable names are case-sensitive.

## Variable precedence

Values are merged from lowest to highest precedence in this order:

1. Collection / folder defaults
2. Selected Environment
3. Request Vars
4. Runtime Vars

Runtime Vars carry over to subsequent requests within the same collection and Environment. They disappear when the app exits or you choose `Clear captured tokens`.

## Switch a variable off

Clear the checkbox next to a variable in the `Environments` screen to keep its value but leave it out of requests. Use this to try a request without the value instead of deleting it. You can also switch off variables from a linked `.env` file. The file itself does not change.

If a request uses a switched-off variable, Free Rider does not send it and tells you which variable is off in which Environment. If the collection or request has a value with the same name, that value is used and the `Console` tab lists the switched-off variable. In scripts, `ctx.env.get` returns no value for it.

The setting stays on this computer and is not shared through Git. Version 0.38 and earlier ignore it, so opening the same workspace there uses switched-off variables in requests again.

## Link `.env` files

You can create multiple Environments or link `.env` files from the `Environments` screen.

For a linked file, edit the source text and use `Apply edits` or `Save file`. `Reload` reads the latest content from disk.

If the file changed outside Free Rider, saving is blocked to avoid overwriting external changes. Reload first and review the latest content.

## Collection Interceptors

Enable them from `Scripts` in the left menu or `Interceptor settings` in the collection overview. They apply to that collection only, and a Ride keeps the Interceptors it started with.

### Before Request example

```js
const token = ctx.vars.get('accessToken')

if (token) {
  req.headers.set('Authorization', 'Bearer ' + token)
}

req.headers.set('X-Environment', ctx.env.get('ENV'))
```

Changes to `req.method`, `req.url`, `req.body`, and `req.headers` in Before Request are applied to the actual network request.

### After Response example

```js
if (req.url.includes('/login') && res.status === 200) {
  ctx.vars.set('accessToken', res.json().accessToken)
}

ctx.log('HTTP', res.status)
```

Environment values are read-only. Only Vars can be changed with `set` and `delete`.

See the [Script API Reference](/en/reference/script-api) for methods and execution limits.
