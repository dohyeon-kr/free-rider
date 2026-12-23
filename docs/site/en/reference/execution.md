---
title: Request Execution Rules and Limits
description: "The rules Free Rider applies when it sends an API request: variable substitution, the 30-second timeout, the 10 MB response limit and redirects."
---

# Execution Rules and Limits

These are the network, Body, and security rules applied by the request execution engine.

## Variable substitution

Values are substituted using the <code v-pre>{{NAME}}</code> syntax. Whitespace around the variable name is ignored.

```text
{{ BASE_URL }}/users
```

If the variable does not exist, the request is not sent and an error is shown.

## URL

- Only HTTP/HTTPS are allowed.
- Username/password in the URL are not allowed.
- Invalid or non-absolute URLs are not sent.
- Redirects are not followed automatically.

## Methods and Body

- Method names in RFC token format are allowed.
- `CONNECT`, `TRACE`, and `TRACK` are blocked.
- Bodies are removed from `GET` and `HEAD` requests.
- Each multipart file can be up to 25MB, and 50MB in total.

## Response

| Item | Limit |
| --- | --- |
| Request timeout | 30 seconds |
| Response Body | Up to 10MB |
| Response decoding | UTF-8 string |

If a response exceeds 10MB, the download is stopped and an error is returned.

## Extract response values

Configured extract mappings can be applied to successful responses (2xx). Free Rider follows a dot path in the JSON Body and stores the result in runtime Vars.

```text
accessToken -> data.auth.accessToken
```

A missing value or an object value is treated as an error. `__proto__`, `constructor`, and `prototype` cannot be used as extracted variable names.

## Interceptor and request order

Execution order:

1. Prepare the request by applying variable substitution and Auth
2. Run the collection Before Request Interceptor
3. Revalidate the URL / method after Before Request
4. Send the HTTP request
5. Process extract mappings for 2xx responses
6. Run the collection After Response Interceptor
7. Apply extracted values and Interceptor Vars changes to the execution result

The Before Request Interceptor changes only the current execution request, not the saved request source.
