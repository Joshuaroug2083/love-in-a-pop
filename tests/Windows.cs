// Compiled only by -Mode LocalTest or -Mode LiveTest, always with isolated data.
using System;
using System.IO;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

namespace LoveInAPop
{
    internal sealed partial class App
    {
        int testAlerts;
        const string Gate = "document.querySelector('#gate')?.open && !document.querySelector('#app-upgrade').open && document.body.classList.contains('windows')";
        static string Unique() { return Guid.NewGuid().ToString("N").Substring(0,14); }

        static void RunTest()
        {
            var dir = Path.Combine(Path.GetTempPath(), "LoveInAPop-test-" + Unique());
            var window = new App(dir) { Opacity = 0, ShowInTaskbar = false };
            window.Shown += async delegate {
                try
                {
                    if (Trusted(Origin + ".other/") || Trusted(Origin + "/api/login") || Trusted("file:///C:/") ||
                        Trusted("https://example.org/") || !Trusted(Origin + "/#app")) throw new Exception("Origin");
                    await window.WaitFor(Gate);
                    await window.WaitFor("document.querySelector('#remember-option').textContent.includes('this PC') && document.querySelector('#gate .app-updates').href.endsWith('#windows')");
                    await window.Snap("windows-code");
                    await window.view.CoreWebView2.ExecuteScriptAsync("document.querySelector('#gate .app-updates').click()");
                    await window.WaitFor("document.querySelector('#app-upgrade').open && document.querySelector('#upgrade-now').hidden && document.querySelector('#upgrade-copy').textContent.includes(LoveDevice.version)");
                    await window.view.CoreWebView2.ExecuteScriptAsync("document.querySelector('#upgrade-later').click()");
                    Console.WriteLine("Windows WebView2 launched with the code screen and no Android updater.");
#if LOCAL_TEST
                    await window.RoundTrip();
#endif
                }
                catch (Exception e)
                {
                    Console.WriteLine(e.ToString());
                    Console.WriteLine(window.status.Text);
                    Environment.ExitCode = 1;
                }
                finally { window.closing = true; window.Close(); }
            };
            Application.Run(window);
        }

        async Task Snap(string name)
        {
            var folder = Path.GetFullPath(Path.Combine("..","tests","screenshots"));
            Directory.CreateDirectory(folder);
            using (var file = File.Create(Path.Combine(folder, name + ".png")))
                await view.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, file);
        }

        async Task WaitFor(string condition)
        {
            for (int i = 0; i < 180; i++)
            {
                if (view != null && view.CoreWebView2 != null &&
                    await view.CoreWebView2.ExecuteScriptAsync("Boolean(" + condition + ")") == "true") return;
                await Task.Delay(125);
            }
            throw new Exception("Timed out waiting for " + condition);
        }

#if LOCAL_TEST
        Task<string> Js(string code) { return view.CoreWebView2.ExecuteScriptAsync(code); }
        async Task Register()
        {
            await WaitFor(Gate);
            await Js("Guide.mark();document.querySelector('#choose-chat').click()");
            await WaitFor("document.querySelector('#account').open");
            await Js("document.querySelector('#signup').click();document.querySelector('#alias').value='win" + Unique() +
                "';document.querySelector('#password').value=document.querySelector('#again').value='" + Unique() +
                "';document.querySelector('#credentials button').click()");
            await WaitFor("document.querySelector('#library-dialog').open && !document.querySelector('#remove-profile').hidden");
            if (!account.Remembered || !account.GuideSeen || account.Read().Count != 4) throw new Exception("Account store");
        }

        async Task Send(string text)
        {
            await Js("document.querySelector('#say').value='" + text + "';document.querySelector('#say').dispatchEvent(new Event('input'));document.querySelector('#send-now').click()");
            await WaitFor("document.querySelector('#stream').textContent.includes('" + text + "')");
        }

        async Task Unlock(string code)
        {
            await WaitFor("document.querySelector('#gate').open && document.querySelector('#unlock button').textContent==='Unlock'");
            await Js("document.querySelector('#secret').value='" + code + "';document.querySelector('#unlock button').click()");
        }

        async Task RoundTrip()
        {
            await Register();
            var other = new App(directory + "-other") { Opacity = 0, ShowInTaskbar = false };
            try
            {
                other.Show();
                await other.Register();
                string code = Unique();
                await Js("Rooms.create({name:'Jamie',from:'Kelly',text:'Hi there'},true,'" + code + "').then(result=>window.inviteLink=result.url)");
                await WaitFor("window.inviteLink && document.querySelector('#shelf strong')?.textContent==='Jamie'");
                string link = await Js("window.inviteLink");
                await Js("document.querySelector('#shelf button').click()");
                await Unlock(code);
                await WaitFor("!document.querySelector('#thread').hidden");
                await other.Js("document.querySelector('#library-dialog').close();document.querySelector('#paste-link').value=" +
                    link + ";document.querySelector('#paste-invite').click()");
                await other.Unlock(code);
                await other.WaitFor("document.querySelector('.greeting').textContent==='Hi there'");
                await other.Js("document.querySelector('.unseal').click()");
                await other.WaitFor("!document.querySelector('#thread').hidden");
                await Send("Hello from Windows");
                await Js("const alertStyle=document.querySelector('#message-style'); alertStyle.value='crystal'; alertStyle.dispatchEvent(new Event('change'))");
                await Js("const style=document.querySelector('#typing-style'); style.value='tick_002'; style.dispatchEvent(new Event('change')); LoveDevice.preference('secret','no')");
                await Task.Delay(350);
                if (!account.Preferences.Contains("tick_002") || account.Preferences.Contains("secret"))
                    throw new Exception("Device preference allowlist");
                await other.WaitFor("document.querySelector('#stream').textContent.includes('Hello from Windows')");
                await Js(@"(async () => {
                    const data=new DataTransfer();
                    data.items.add(new File([await (await fetch('/preview.png')).blob()],'paste.png',{type:'image/png'}));
                    document.querySelector('#say').dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,cancelable:true}));
                })()");
                await WaitFor("document.querySelector('#sample img')?.naturalWidth===1200");
                await Js("document.querySelector('#caption').value='From the clipboard';document.querySelector('#send-now').click()");
                await other.WaitFor("document.querySelector('.media-caption')?.textContent==='From the clipboard'");
                await other.Js("Array.from(document.querySelectorAll('.bubble button')).find(e=>e.textContent==='View photo').click()");
                await other.WaitFor("document.querySelector('.bubble img')?.naturalWidth===1200");
                Console.WriteLine("Pasted photo preview, caption and delivery passed in WebView2.");
                await Js(@"(() => {
                    const data=new DataTransfer();
                    data.items.add(new File(['Clipboard test'],'clipboard.txt',{type:'text/plain'}));
                    document.querySelector('#say').dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,cancelable:true}));
                })()");
                await WaitFor("document.querySelector('#sample .file-card')?.textContent.includes('clipboard.txt')");
                await Js("document.querySelector('#send-now').click()");
                await other.WaitFor("document.querySelector('.bubble .file-card')?.textContent.includes('clipboard.txt')");
                await other.Js("document.querySelector('.bubble .file-card').click()");
                var exported = Path.Combine(other.directory,"clipboard.txt");
                for (int i=0; i<100 && !File.Exists(exported); i++) await Task.Delay(100);
                if (!File.Exists(exported) || File.ReadAllText(exported)!="Clipboard test") throw new Exception("Windows file download");
                Console.WriteLine("Pasted file received and saved in WebView2.");
                await WaitFor("document.querySelector('#connection').textContent==='Online'");
                var saved = account.Read();
                if (saved.Count != 5 || !saved.ContainsKey("last") || saved.ContainsValue(code)) throw new Exception("Unexpected remembered fields");
                Console.WriteLine("Registration, shared code, invitation, presence and live message passed.");
                Close();
                if (view != null || !background || !tray.Visible) throw new Exception("Lock to tray");
                await Task.Delay(1600);
                await other.Send("Tray test");
                await other.WaitFor("document.querySelector('.receipt')?.getAttribute('aria-label')==='Delivered'");
                for (int i=0; i<80 && testAlerts == 0; i++) await Task.Delay(100);
                if (testAlerts != 1) throw new Exception("Expected one tray alert");
                if (account.AlertTone != "crystal") throw new Exception("Wrong background tone");
                foreach (var tone in new[]{"doublepop","bubbles","crystal","bounce","spark","pulse"})
                    using (var file = ChatTray.Audio(tone))
                        if (file == null || file.Length < 1000 || file.ReadByte() != 'R') throw new Exception("Missing WAV");
                Console.WriteLine("Closing locked the app. A tray alert confirmed delivery without reading.");
                Open(true);
                await WaitFor(Gate + " && document.querySelector('#unlock button').textContent==='Unlock' && !document.querySelector('#secret').value && !document.querySelector('#app-options').hidden");
                await WaitFor("document.querySelector('#typing-style').value==='tick_002'");
                await WaitFor("document.querySelector('#message-style').value==='crystal'");
                await Js("document.querySelector('#choose-chat').click()");
                await WaitFor("document.querySelector('#shelf strong')?.textContent==='Jamie' && document.querySelector('#shelf .unread-count')?.textContent==='1'");
                await other.Send("Another one");
                await WaitFor("document.querySelector('#shelf .unread-count')?.textContent==='2'");
                await Snap("windows-inbox");
                await Js("document.querySelector('#shelf button').click()");
                await Unlock(code);
                await WaitFor("!document.querySelector('#thread').hidden && document.querySelector('#stream').textContent.includes('Tray test')");
                await Snap("windows-chat");
                await Js("document.querySelector('#back-chats').click()");
                await WaitFor("document.querySelector('#library-dialog').open && !document.querySelector('#lock-inbox').hidden && document.querySelector('#shelf strong')?.textContent==='Jamie'");
                await Js("document.querySelector('#shelf button').click()");
                await WaitFor("!document.querySelector('#thread').hidden && document.querySelector('#stream').textContent.includes('Tray test')");
                Console.WriteLine("The unlocked Windows chat reopened directly from My chats.");
                await Js("document.querySelector('#lock').click()");
                await WaitFor(Gate + " && document.querySelector('#unlock button').textContent==='Unlock'");
                await Js("window.confirm=()=>true;document.querySelector('#switch-account').click()");
                await WaitFor(Gate + " && document.querySelector('#switch-account').hidden");
                if (account.Remembered) throw new Exception("Failed to forget sign-in");
                Console.WriteLine("Alert entry, account restore, names, live unread counts, unlock, lock and sign-out passed.");
            }
            finally { other.closing = true; other.Close(); }
        }
#endif
    }
}
