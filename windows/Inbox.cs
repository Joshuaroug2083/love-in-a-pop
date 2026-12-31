using System;
using System.Collections.Generic;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Net.WebSockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

namespace LoveInAPop
{
    // The tray never opens the web app. Its only authenticated call is to
    // /inbox, which has no access to message bodies or ability to mark read.
    internal sealed class Inbox
    {
        class Item { public string room { get; set; } public int latest { get; set; } public long at { get; set; } }
        class Page { public Item[] items { get; set; } public bool more { get; set; } public string live { get; set; } }
        static readonly HttpClient client = new HttpClient(new HttpClientHandler {
            AllowAutoRedirect = false, UseCookies = false
        }) { Timeout = TimeSpan.FromSeconds(18) };
        readonly JavaScriptSerializer json = new JavaScriptSerializer();
        readonly string user, login;
        readonly Action<long> notify;
        readonly Dictionary<string,int> delivered = new Dictionary<string,int>();
        long lastAlert;

        public Inbox(string id, string proof, long previousAlert, Action<long> alert)
        {
            user = id;
            login = proof;
            lastAlert = previousAlert;
            notify = alert;
        }

        static string Hex(byte[] value) { return BitConverter.ToString(value).Replace("-", "").ToLowerInvariant(); }

        async Task<Page> Fetch(int offset, string digest, Dictionary<string,int> confirmed, CancellationToken stop)
        {
            using (var request = new HttpRequestMessage(HttpMethod.Post, App.Origin + "/api/inbox"))
            {
                request.Headers.Add("Origin", App.Origin);
                request.Headers.Add("X-User", user);
                request.Headers.Add("X-Login", login);
                request.Content = new ByteArrayContent(Encoding.UTF8.GetBytes(json.Serialize(
                    new { offset, watch = digest, delivered = confirmed })));
                request.Content.Headers.ContentType = new MediaTypeHeaderValue("application/json");
                using (var response = await client.SendAsync(request, stop))
                {
                    if ((int)response.StatusCode == 401) throw new UnauthorizedAccessException();
                    if ((int)response.StatusCode == 429) await Task.Delay(60000, stop);
                    response.EnsureSuccessStatusCode();
                    return json.Deserialize<Page>(await response.Content.ReadAsStringAsync());
                }
            }
        }

        async Task<string> Check(string digest, CancellationToken stop)
        {
            long newest = 0;
            string live = null;
            for (int offset = 0; ; offset += 12)
            {
                Page page = await Fetch(offset, offset == 0 ? digest : null, null, stop);
                if (offset == 0) live = page.live;
                var confirm = new Dictionary<string,int>();
                foreach (var item in page.items)
                {
                    newest = Math.Max(newest, item.at);
                    int previous;
                    if (!delivered.TryGetValue(item.room, out previous) || previous < item.latest)
                        confirm[item.room] = item.latest;
                }
                if (confirm.Count > 0)
                {
                    await Fetch(offset, null, confirm, stop);
                    foreach (var pair in confirm) delivered[pair.Key] = pair.Value;
                }
                if (!page.more) break;
            }
            stop.ThrowIfCancellationRequested();
            if (newest > lastAlert)
            {
                lastAlert = newest;
                notify(newest);
            }
            return live;
        }

        public async Task Listen(CancellationToken stop)
        {
            // Compare only server times. The PC clock may be ahead or behind.
            int retry = 3000;
            while (!stop.IsCancellationRequested)
            {
                try
                {
                    byte[] bytes = new byte[32];
                    using (var rng = RandomNumberGenerator.Create()) rng.GetBytes(bytes);
                    string ticket = Hex(bytes), digest;
                    using (var hash = SHA256.Create()) digest = Hex(hash.ComputeHash(Encoding.UTF8.GetBytes(ticket)));
                    string live = await Check(digest, stop);
                    if (live == null || !Regex.IsMatch(live, "^[a-f0-9]{64}$")) throw new FormatException();
                    using (var socket = new ClientWebSocket())
                    {
                        socket.Options.AddSubProtocol("shelf");
                        socket.Options.AddSubProtocol(ticket);
                        socket.Options.SetRequestHeader("Origin", App.Origin);
                        var address = new UriBuilder(App.Origin) {
                            Scheme = App.Origin.StartsWith("https://") ? "wss" : "ws", Path = "/api/" + live + "/shelf-live"
                        }.Uri;
                        using (var opening = CancellationTokenSource.CreateLinkedTokenSource(stop))
                        {
                            opening.CancelAfter(12000);
                            await socket.ConnectAsync(address, opening.Token);
                        }
                        retry = 3000;
                        await Check(null, stop); // Cover the handshake gap.
                        var buffer = new ArraySegment<byte>(new byte[64]);
                        while (!stop.IsCancellationRequested && socket.State == WebSocketState.Open)
                        {
                            var signal = socket.ReceiveAsync(buffer, stop);
                            while (true)
                            {
                                using (var wait = CancellationTokenSource.CreateLinkedTokenSource(stop))
                                {
                                    if (await Task.WhenAny(signal, Task.Delay(90000, wait.Token)) == signal)
                                    {
                                        wait.Cancel();
                                        break;
                                    }
                                }
                                stop.ThrowIfCancellationRequested();
                                await Check(null, stop);
                            }
                            var message = await signal;
                            if (message.MessageType != WebSocketMessageType.Text || !message.EndOfMessage ||
                                Encoding.UTF8.GetString(buffer.Array, 0, message.Count) != "refresh") break;
                            await Check(null, stop);
                        }
                    }
                }
                catch (UnauthorizedAccessException) { return; }
                catch (Exception) { if (stop.IsCancellationRequested) return; }
                try { await Task.Delay(retry, stop); }
                catch (OperationCanceledException) { return; }
                retry = Math.Min(retry * 2, 30000);
            }
        }
    }
}
