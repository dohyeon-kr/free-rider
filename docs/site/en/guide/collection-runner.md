# Ride

A **Course** is a saved ordered sequence of HTTP requests. A **Ride** is the action of executing that Course.

Store repeatable flows such as login → current user → profile update as Courses, then Ride them whenever you need to verify the flow. A collection can contain multiple Courses.

## Create Courses

Use the Course selector on the Ride screen to switch the current Course, and choose `New course` to add another execution path.

Each Course stores its own:

- Course name
- Ordered endpoint steps
- Stop-on-failure setting

## Insert requests

Choose `Insert request`, search by request name, method, or URL, then click a result or press Enter.

The same endpoint can appear multiple times, which makes macro-style Courses possible:

```text
POST Login
GET Current user
PATCH Profile
GET Current user
```

Use the `+` control before a step to insert a new endpoint at that exact position.

## Ride a Course

Choose `Run Ride` to execute every step in the selected Course from top to bottom.

A step passes when the HTTP status is below 400 and request scripts complete without errors. If any step fails, the Ride result is FAIL.

Enable `Stop on failure` to stop at the first failed step. Manual cancellation is reported as STOPPED.

::: warning Ride uses saved requests
Ride executes the last saved request, not the draft currently in the editor. Save with <kbd>Cmd</kbd> + <kbd>S</kbd> before running.
:::

## Ride in the terminal and CI

One command runs the same Course without the app. [Terminal and CI](./cli.md) explains its exit codes and its JSON and JUnit reports, with an example for GitHub Actions.

## Configure and Ride Courses through MCP

AI tools connected through [MCP](/en/guide/mcp) can build and run Courses too. The `build_ride` prompt turns a flow you describe into an order with its variables connected.

- `list_courses`: list Courses in a collection
- `get_course`: inspect ordered endpoint steps
- `set_course`: create or replace a Course from request IDs
- `delete_course`: delete a Course
- `ride_course`: Ride a saved Course

`set_course.requestIds` preserves order and may contain the same request ID more than once.

## Pass values between requests

Runtime Vars stored by response extraction or After Response scripts are available to later steps.

```js
const body = res.json()
ctx.vars.set('accessToken', body.accessToken)
```

```text
Authorization: Bearer {{accessToken}}
```

## Ride through the Mock Proxy

Turn on **Run Ride through the Mock Proxy** on the Ride screen to send requests to the Mock Proxy running for the same collection. Requests that start with <code v-pre>{{baseUrl}}</code> and absolute URLs that match the Upstream work. Other addresses produce an error. Saved request URLs do not change.

A course with a Mock scenario always goes through the proxy, even with this option off. In MCP, turn it on with `useMockProxy` in `set_course`.

## Course-bound Mock scenarios

A Course can bind a named Mock profile through **Mock scenario for this course**. Riding it temporarily activates the profile on the local Mock Proxy and restores the previous selection when execution completes. The Mock server must already be running for the same collection. Concurrent scenario changes are blocked while the Course executes.

MCP `set_course` also accepts `mockScenarioId`. Use an empty string to leave the current Mock profile unchanged.
