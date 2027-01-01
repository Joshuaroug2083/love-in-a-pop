using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Win32;
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Threading;
using System.Net;
using System.Windows.Forms;

[assembly: AssemblyTitle("Love in a Pop")]
[assembly: AssemblyProduct("Love in a Pop")]
[assembly: AssemblyVersion("1.0.5.0")]
[assembly: System.Runtime.Versioning.TargetFramework(".NETFramework,Version=v4.8")]

namespace LoveInAPop
{
    internal sealed partial class App : Form
    {
#if LOCAL_TEST
        internal const string Origin = "http://127.0.0.1:8799";
#else
        internal const string Origin = "https://love-in-a-pop.joshuaredeem.workers.dev";
#endif
        const string NameText = "Love in a Pop";
        const string Help = "https://joshuaroug2083.github.io/love-in-a-pop/help/";
        const string Updates = "https://joshuaroug2083.github.io/love-in-a-pop/#windows";
        readonly Account account;
        readonly string directory;
        readonly ChatTray tray;
        readonly Button status;
        WebView2 view;
        CancellationTokenSource alerts;
        bool closing, background;
        long lastAlert;
        string alertUser;
        FormWindowState previous = FormWindowState.Normal;

        [STAThread]
        static void Main()
        {
            ServicePointManager.SecurityProtocol = SecurityProtocolType.SystemDefault;
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
#if LOCAL_TEST || LIVE_TEST
            RunTest();
#else
            bool first;
            using (var wake = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\LoveInAPop.Open.1", out first))
            {
                if (!first) { wake.Set(); return; }
                string dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "LoveInAPop", "Desktop");
                using (var window = new App(dir))
                {
                    var handle = window.Handle;
                    var wait = ThreadPool.RegisterWaitForSingleObject(wake, delegate {
                        try { window.BeginInvoke(new Action(() => window.Open(false))); }
                        catch (InvalidOperationException) { }
                    }, null, -1, false);
                    Application.Run(window);
                    wait.Unregister(null);
                }
            }
#endif
        }

        App(string dir)
        {
            directory = dir;
            account = new Account(dir);
            Text = NameText;
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.FromArgb(255, 225, 234);
            AutoScaleMode = AutoScaleMode.Dpi;
            AutoScaleDimensions = new SizeF(96, 96);
            MinimumSize = new Size(370, 470);
            Size = new Size(644, 820);
            status = new Button {
                Text = "Opening Love in a Pop…", ForeColor = Color.FromArgb(175, 19, 73),
                FlatStyle = FlatStyle.Flat, Dock = DockStyle.Fill,
                Font = new Font("Segoe UI", 13, FontStyle.Bold), Cursor = Cursors.Hand
            };
            status.FlatAppearance.BorderSize = 0;
            status.Click += delegate { if (status.Enabled) LoadChat(false); };
            Controls.Add(status);
            var menu = new ContextMenuStrip();
            menu.Items.Add("Open Love in a Pop", null, delegate { Open(false); });
            menu.Items.Add("Quit", null, delegate { closing = true; Close(); });
            tray = new ChatTray(Icon, NameText, menu, Open);
            Shown += delegate {
                var area = Screen.FromControl(this).WorkingArea;
                if (Height > area.Height) { Height = area.Height; Top = area.Top; }
                LoadChat(false);
            };
            Resize += delegate {
                if (WindowState == FormWindowState.Minimized) LockWindow(false);
                else if (background && Visible) Open(false);
                else previous = WindowState;
            };
            SystemEvents.SessionSwitch += SessionChanged;
            SystemEvents.PowerModeChanged += PowerChanged;
            FormClosing += (sender,e) => {
                if (!closing && e.CloseReason == CloseReason.UserClosing && account.Remembered)
                {
                    e.Cancel = true;
                    LockWindow(true);
                }
            };
            FormClosed += delegate {
                closing = true;
                SystemEvents.SessionSwitch -= SessionChanged;
                SystemEvents.PowerModeChanged -= PowerChanged;
                StopAlerts();
                tray.Dispose();
                menu.Dispose();
                DiscardView();
            };
        }

        void SessionChanged(object sender, SessionSwitchEventArgs e)
        {
            if (e.Reason == SessionSwitchReason.SessionLock) WindowState = FormWindowState.Minimized;
        }

        void PowerChanged(object sender, PowerModeChangedEventArgs e)
        {
            if (e.Mode == PowerModes.Suspend) WindowState = FormWindowState.Minimized;
        }

        void DiscardView()
        {
            var old = view;
            view = null;
            if (old != null) { Controls.Remove(old); old.Dispose(); }
        }

        void StopAlerts()
        {
            tray.Visible = false;
            if (alerts == null) return;
            alerts.Cancel();
            alerts.Dispose();
            alerts = null;
        }

        async void LockWindow(bool hide)
        {
            if (closing) return;
            if (hide) Hide();
            if (background) return;
            background = true;
            DiscardView();
            if (!account.Remembered) return;
            tray.Visible = true;
            try
            {
                var saved = account.Read();
                alerts = new CancellationTokenSource();
                string id = (string)saved["id"];
                if (alertUser != id) { alertUser = id; lastAlert = 0; }
                var inbox = new Inbox(id, (string)saved["login"], lastAlert, OnAlert);
                await inbox.Listen(alerts.Token);
            }
            catch (Exception) { /* The next launch can still ask for sign-in. */ }
        }

        void OnAlert(long timestamp)
        {
            if (!background || closing) return;
            lastAlert = timestamp;
#if LOCAL_TEST || LIVE_TEST
            testAlerts++;
#else
            tray.Alert(account.AlertTone);
#endif
        }

        void Open(bool fromAlert)
        {
            if (closing) return;
            bool locked = background;
            background = false;
            StopAlerts();
            if (WindowState == FormWindowState.Minimized) WindowState = previous;
            if (!Visible) Show();
            Activate();
            if (locked) LoadChat(fromAlert);
            else if (view != null) view.Focus();
        }

        static bool Trusted(string address)
        {
            Uri url;
            return Uri.TryCreate(address, UriKind.Absolute, out url) &&
                url.GetLeftPart(UriPartial.Authority) == Origin && url.UserInfo == "" &&
                url.AbsolutePath == "/" && url.Query == "";
        }

        static void OpenExternal(string address)
        {
            if (address == Origin + "/help/") address = Help;
            Uri target;
            if (!Uri.TryCreate(address,UriKind.Absolute,out target) || !String.IsNullOrEmpty(target.UserInfo) ||
                String.IsNullOrEmpty(target.Host) || (target.Scheme != Uri.UriSchemeHttps && target.Scheme != Uri.UriSchemeHttp)) return;
            address = target.AbsoluteUri;
            try { Process.Start(new ProcessStartInfo(address) { UseShellExecute = true }); }
            catch (System.ComponentModel.Win32Exception) { MessageBox.Show("Open this page in a browser\n" + address, NameText); }
        }

        void Offline()
        {
            if (closing || background) return;
            if (view != null) view.Hide();
            status.Text = "Can’t reach your chats.\nCheck your internet and click to try again.";
            status.Enabled = true;
            status.BringToFront();
        }

        async void LoadChat(bool fromAlert)
        {
            if (closing || background) return;
            DiscardView();
            status.Enabled = false;
            status.Text = "Opening Love in a Pop…";
            var control = view = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = BackColor, AllowExternalDrop = false };
            Controls.Add(control);
            try
            {
                var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(directory, "WebView"));
                if (view != control) return;
                var options = env.CreateCoreWebView2ControllerOptions();
                options.IsInPrivateModeEnabled = true;
                await control.EnsureCoreWebView2Async(env, options);
                if (view != control) return;
                var web = control.CoreWebView2;
                web.Settings.AreHostObjectsAllowed = false;
                web.Settings.AreDevToolsEnabled = false;
                web.Settings.IsGeneralAutofillEnabled = false;
                web.Settings.IsPasswordAutosaveEnabled = false;
                web.Settings.IsSwipeNavigationEnabled = false;
                web.Settings.AreBrowserAcceleratorKeysEnabled = false;
                web.ContextMenuRequested += (s,e) => {
                    for (int i = e.MenuItems.Count - 1; i >= 0; i--)
                    {
                        switch (e.MenuItems[i].Name)
                        {
                            case "cut": case "copy": case "paste": case "selectAll": case "undo": case "redo": break;
                            default: e.MenuItems.RemoveAt(i); break;
                        }
                    }
                    if (e.MenuItems.Count == 0) e.Handled = true;
                };
                web.Settings.IsStatusBarEnabled = false;
                web.Settings.IsBuiltInErrorPageEnabled = false;
                web.NavigationStarting += (s,e) => {
                    if (Trusted(e.Uri)) return;
                    e.Cancel = true;
                    if (e.IsUserInitiated) OpenExternal(e.Uri);
                };
                web.FrameNavigationStarting += (s,e) => { e.Cancel = true; };
                web.NewWindowRequested += (s,e) => {
                    e.Handled = true;
                    if (e.IsUserInitiated) OpenExternal(e.Uri);
                };
                web.DownloadStarting += (s,e) => {
                    e.Cancel = true;
                    var download = e.DownloadOperation;
                    if (view != control || !Trusted(web.Source) ||
                        !download.Uri.StartsWith("blob:" + Origin + "/", StringComparison.Ordinal)) return;
                    bool sticker = download.MimeType == "image/webp";
                    if (!sticker && download.MimeType != "application/octet-stream") return;
                    string name = sticker ? "Love-in-a-Pop.webp" : Path.GetFileName(e.ResultFilePath);
                    if (!System.Text.RegularExpressions.Regex.IsMatch(name,
                        @"\.(pdf|txt|csv|rtf|docx?|xlsx?|pptx?|od[stp]|epub|zip|7z|rar|gz|tar|mp3|m4a|wav|ogg|opus|flac|aac|mp4|mov|webm|mkv|png|jpe?g|gif|avif|webp|heic|heif|bmp|download)$",
                        System.Text.RegularExpressions.RegexOptions.IgnoreCase)) name += ".download";
                    // Let WebView2 finish the event before opening a modal save picker.
                    var pendingSave = e.GetDeferral();
                    BeginInvoke(new Action(() => {
                        using (pendingSave)
                        {
                            if (view != control || !Trusted(web.Source)) return;
#if LOCAL_TEST
                            if (name != "clipboard.txt") return;
                            e.ResultFilePath = Path.Combine(directory,name);
#else
                            using (var dialog = new SaveFileDialog { FileName = name, Filter = sticker ? "WebP sticker|*.webp" : "Chat attachment|*.*",
                                OverwritePrompt = true, RestoreDirectory = true })
                            {
                                if (dialog.ShowDialog(this) != DialogResult.OK || view != control ||
                                    !String.Equals(Path.GetExtension(dialog.FileName),Path.GetExtension(name),StringComparison.OrdinalIgnoreCase)) return;
                                e.ResultFilePath = dialog.FileName;
                            }
#endif
                            e.Handled = true;
                            e.Cancel = false;
                        }
                    }));
                };
                web.PermissionRequested += (s,e) => {
                    if (view != control || !Trusted(web.Source) || !Trusted(e.Uri) ||
                        e.PermissionKind != CoreWebView2PermissionKind.Microphone)
                        e.State = CoreWebView2PermissionState.Deny;
                    // WebView2 presents its own permission prompt for the mic.
                };
                web.ProcessFailed += (s,e) => { if (view == control) Offline(); };
                web.NavigationCompleted += async (s,e) => {
                    if (view != control || e.WebErrorStatus == CoreWebView2WebErrorStatus.OperationCanceled) return;
                    if (!e.IsSuccess || e.HttpStatusCode >= 400 || !Trusted(web.Source)) { Offline(); return; }
                    try
                    {
                        string ready = await web.ExecuteScriptAsync("typeof Rooms !== 'undefined' && !!document.querySelector('#gate')");
                        if (view != control) return;
                        if (ready != "true") { Offline(); return; }
                        control.BringToFront();
                        control.Focus();
                    }
                    catch { if (view == control) Offline(); }
                };
                web.WebMessageReceived += (s,e) => {
                    if (view != control || !Trusted(e.Source) || !Trusted(web.Source)) return;
                    try
                    {
                        var result = account.Handle(e.TryGetWebMessageAsString());
                        if (result != null) web.PostWebMessageAsString(result);
                    }
                    catch (ArgumentException) { }
                };
                await web.AddScriptToExecuteOnDocumentCreatedAsync(@"
                    (() => {
                        if (window !== top || location.origin !== '" + Origin + @"' || location.pathname !== '/' || location.search) return;
                        try {
                            for (const [key,value] of Object.entries(" + account.Preferences + @")) localStorage.setItem(key,value);
                        } catch {}
                        const device = window.LoveDevice = {
                            platform:'windows', version:'" + Assembly.GetExecutingAssembly().GetName().Version.ToString(3) + @"',
                            guideSeen:" + (account.GuideSeen ? "true" : "false") + @",
                            preference:(name,value) => chrome.webview.postMessage(JSON.stringify({op:'preference',name,value})),
                            postMessage:message => chrome.webview.postMessage(message)
                        };
                        chrome.webview.addEventListener('message',e => device.onmessage?.(e));
                    })();");
                if (view == control) web.Navigate(Origin + (fromAlert ? "/#app-alert" : "/#app"));
            }
            catch (WebView2RuntimeNotFoundException)
            {
                if (view == control) {
                    Offline();
                    status.Text = "Install Microsoft Edge WebView2 Runtime,\nthen click here to try again.";
                }
            }
            catch (Exception) { if (view == control) Offline(); }
        }
    }
}
