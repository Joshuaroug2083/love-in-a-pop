using System;
using System.Drawing;
using System.IO;
using System.Media;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace LoveInAPop
{
    // WinForms NotifyIcon doesn't expose NIIF_NOSOUND. Use the shell directly
    // to avoid playing the Windows default alert over the chosen sound.
    internal sealed class ChatTray : NativeWindow, IDisposable
    {
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        struct IconData
        {
            public int size;
            public IntPtr window;
            public int id, flags, callback;
            public IntPtr icon;
            [MarshalAs(UnmanagedType.ByValTStr,SizeConst=128)] public string tip;
            public int state, mask;
            [MarshalAs(UnmanagedType.ByValTStr,SizeConst=256)] public string body;
            public int timeout;
            [MarshalAs(UnmanagedType.ByValTStr,SizeConst=64)] public string title;
            public int infoFlags;
            public Guid guid;
            public IntPtr balloon;
        }

        [DllImport("shell32.dll",CharSet=CharSet.Unicode)]
        static extern bool Shell_NotifyIcon(int operation,ref IconData data);
        [DllImport("shell32.dll")]
        static extern int SHQueryUserNotificationState(out int state);
        [DllImport("user32.dll",CharSet=CharSet.Unicode)]
        static extern int RegisterWindowMessage(string name);
        [DllImport("user32.dll")]
        static extern bool SetForegroundWindow(IntPtr window);

        const int Callback = 0x8001;
        readonly int restart = RegisterWindowMessage("TaskbarCreated");
        readonly ContextMenuStrip menu;
        readonly Action<bool> open;
        readonly Icon icon;
        readonly string name;
        bool visible;
        string pending;
        SoundPlayer player;

        public ChatTray(Icon icon,string name,ContextMenuStrip menu,Action<bool> open)
        {
            this.icon = icon;
            this.name = name;
            this.menu = menu;
            this.open = open;
            CreateHandle(new CreateParams());
        }

        IconData Data()
        {
            return new IconData {size=Marshal.SizeOf(typeof(IconData)),window=Handle,id=1,
                flags=1|2|4,callback=Callback,icon=icon.Handle,tip=name};
        }

        void Add() { var data = Data(); Shell_NotifyIcon(0,ref data); }
        public bool Visible {
            get { return visible; }
            set {
                if (value == visible) return;
                visible = value;
                if (visible) Add();
                else {
                    pending = null;
                    var data = Data();
                    Shell_NotifyIcon(2,ref data);
                }
            }
        }

        public void Alert(string tone)
        {
            if (!visible) return;
            var data = Data();
            data.flags = 0x10; // NIF_INFO
            data.title = name;
            data.body = "You have a new message. Open with your shared code.";
            data.timeout = 6000;
            data.infoFlags = 0x10 | 0x80; // NIIF_NOSOUND and NIIF_RESPECT_QUIET_TIME
            pending = tone;
            if (!Shell_NotifyIcon(1,ref data)) pending = null;
        }

        internal static Stream Audio(string tone)
        {
            return Assembly.GetExecutingAssembly().GetManifestResourceStream("message_" + tone + ".wav");
        }

        void Play()
        {
            string tone = pending;
            pending = null;
            int state;
            if (!visible || tone == null || tone == "silent" ||
                SHQueryUserNotificationState(out state) != 0 || state != 5) return;
            try {
                var stream = Audio(tone);
                if (stream == null) return;
                if (player != null) player.Dispose();
                player = new SoundPlayer(stream);
                player.Play();
            } catch (Exception) { /* The visual alert still works without audio. */ }
        }

        protected override void WndProc(ref Message message)
        {
            if (message.Msg == restart && visible) Add();
            if (message.Msg == Callback && visible) {
                switch (message.LParam.ToInt32()) {
                    case 0x0202: open(false); break; // WM_LBUTTONUP
                    case 0x0205:
                        SetForegroundWindow(Handle);
                        menu.Show(Cursor.Position);
                        break;
                    case 0x0402: Play(); break; // NIN_BALLOONSHOW
                    case 0x0405: open(true); break; // NIN_BALLOONUSERCLICK
                }
            }
            base.WndProc(ref message);
        }

        public void Dispose()
        {
            Visible = false;
            if (player != null) player.Dispose();
            DestroyHandle();
        }
    }
}
