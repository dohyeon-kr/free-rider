# Concurrent requests

Send one saved request many times at once. Use it for two things.

- **All at once**: see whether something that should happen once, such as a coupon, a payment, stock or a signup, happens twice when requests arrive together.
- **Keep sending**: keep a set number of requests open and see whether the server slows down.

This is not a tool for large load tests. It sends up to **100** at once and **1,000** in total. Only send to your own server or a test server.

## Sending {#send}

1. Open an HTTP request and choose **Concurrent requests** at the top. It uses the request on your screen and the selected environment.
2. Enter how many under **At once**. It starts at 10. With **Keep sending**, enter a **Total** too.
3. Choose **Send 10**. Free Rider shows the method, address, and count, and asks every time. It points out a server that is not this computer, and requests that can change data, such as POST, PUT, PATCH, and DELETE. Once you confirm, it sends exactly the addresses and values you saw, even if a variable or cookie changes while you read.
4. Choose **Stop** while it runs, and requests that have not gone out are not sent. For requests already sent, it stops waiting and shows **No response**. The server may still have processed them.

Reloading the window while it runs does not lose it. The request opens again with its results so far, and **Stop** still works. If the request was never saved there is nowhere to show it, so the run stops.

The counts and the pass condition are remembered per request on this Mac only, and never go into the collection or a Git repository.

## Pass condition {#expect}

Set a condition such as "exactly 1 successful (2xx) response", and the result starts with **Passed** or **Failed**. Requests that change data start with this condition.

- What to count: successful (2xx) responses, different successful responses, 4xx, 5xx, or a status code you type
- Comparison: exactly, at most, at least

If some requests got no response and that could change the result, it shows **Not known yet** instead of passing or failing.

## Values per request {#data}

Use this to act as several users at once. Open **Values per request** and paste a CSV or JSON list, or open a file. Each request uses one row, and it starts over when rows run out.

```csv
email,token
kim@example.com,token-1
lee@example.com,token-2
```

In the request, write <code v-pre>{{email}}</code> and <code v-pre>{{token}}</code>. A value from the list wins over another variable with the same name. Without a list, <code v-pre>{{$index}}</code> still gives the number of the request, starting at 1. When you send a single request, and in every step of a Ride, <code v-pre>{{$index}}</code> is 1.

Numbers in a JSON list are sent as written. A large ID such as `9007199254740993` does not change.

The list may hold tokens, so it is not saved. It is gone when you close the app.

## Reading the result {#result}

- **Sent request**: the method, address, and environment that were really used. It stays the same when you change the request afterwards.
- **Send spread**: the time between the first and the last request leaving this computer. When they reached the server is not known here.
- **Median, 95%, Slowest**: the time from sending to the whole response. Time to connect is not included.
- **Status codes**: how many responses had each status code.
- **Responses by body**: how many responses had the same body. If something should happen once and there are two or more kinds of successful responses, it may have been processed twice. Turn off **Ignore times and ids** to compare the bodies as they are.
- **In the order sent**: a bar for each request shows when it was sent and when it finished. Click one to see the whole request and response.

Click a status code or a body to keep only those requests. When you send again to the same address and environment with the same settings, the times of the last run appear next to the new ones.

Results are not written to a file or to Track. The last 6 runs are kept until you close the app.

## How they leave at the same moment {#timing}

All connections are opened first, so a slow connection does not hold one request back. The method depends on the HTTP version the server uses, and the result shows which one it was.

| | HTTP/2 | HTTP/1.1 |
| --- | --- | --- |
| Connections | All requests share one, or [more if the server needs it](#notes) | One per request |
| How they are sent | All requests leave in one write | Everything but the last part is sent ahead, then the last parts follow one after another |
| Send spread | Almost none | Grows with the count. On the same computer, about 1 ms for 10 and a few ms for 100 |

If an HTTPS server supports HTTP/2, HTTP/2 is used, otherwise HTTP/1.1. Requests with large bodies are split over several writes in HTTP/2 as well, but their last parts leave together.

## Scripts and cookies {#isolation}

Each request is handled on its own. All of them start with the same variables and cookies. Values set by scripts or taken from a response, and cookies the server sends, are dropped when that request ends. Requests do not mix with each other and do not affect what you send next.

Before Request scripts all run first, and sending starts when they are done. A time or signature made by a script can be slightly older than the moment it is sent. If a script fails, **All at once** sends nothing, and **Keep sending** marks only that request as **Failed**.

Before the confirmation, the script runs once for the first request to find out the address.

- If the script leaves the address alone, every request must keep the method and path shown in the confirmation. The script may still change the part after `?`.
- If the script chooses the address, the confirmation says so. Paths and the part after `?` may then differ between requests, but the method and server must be the ones shown.

If any request is about to go elsewhere, the run stops.

## OAuth 2.0 tokens {#oauth}

Requests that use [OAuth 2.0](./requests.md#oauth) all share one token. If there is none or it is about to expire, a new one is fetched **once** before sending, and the confirmation shows the address it comes from. If that fails, no request is sent and you see why. If a login is needed, you are told so instead of seeing the confirmation.

The token does not change while sending. If it expires during a long run, later responses can be 401. To send with a different token per user, switch the auth type to **Bearer Token** and put the tokens in the [list](#data).

Tokens the app received show as `[REDACTED]` in results and logs, even when the server sends one back in its response.

## Good to know {#notes}

An HTTP/2 server can limit how many requests it takes at once on one connection. If that limit is lower than the number under **At once**, more connections are opened so that as many as you entered really are under way. Sending 50 at once to a server with a limit of 5 uses 10 connections. To the server this looks like one user with several connections.

- If the server takes no more connections, the requests keep going over the ones that are open. The result then says how many were really open at once. If connections end partway and cannot be replaced, it also says how few it became. With **All at once**, requests without a place show as **Failed**.
- A request that has not left this computer does not count as sent, and when that is not certain it shows as **No response**. The time it waited for its turn is not part of **Time**.
- A request that was sent is never sent again on its own. That is also true when the server closes the connection or refuses the request: it stays as **No response**.

## When it is not available {#limits}

- SSE and WebSocket requests. Check those one connection at a time with [Test an SSE Response](./test-sse.md) and [Test a WebSocket Connection](./test-websocket.md)
- Addresses that go through a proxy
- Servers that need a client certificate
- The `TE` header (except `trailers`) and the `HTTP2-Settings` header with an HTTP/2 server. HTTP/2 does not allow them, so nothing is sent and you see why

AI tools do the same with [`send_concurrent`](./mcp.md#concurrent). The app asks every time.
