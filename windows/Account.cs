using System;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using Fields = System.Collections.Generic.Dictionary<string, object>;

namespace LoveInAPop
{
    // Only the Windows user who chose "Remember" can restore the account.
    // Credentials never go in the install directory or WebView storage.
    internal sealed class Account
    {
        const string Id = "[0-9a-f]{64}";
        readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 2048, RecursionLimit = 3 };
        readonly string path;
        readonly string guide;
        readonly string preferences;

        internal Account(string directory)
        {
            Directory.CreateDirectory(directory);
            path = Path.Combine(directory, "account.dat");
            guide = Path.Combine(directory, "guide.seen");
            preferences = Path.Combine(directory, "preferences.json");
        }

        public bool GuideSeen { get { return File.Exists(guide); } }
        public bool Remembered { get { return File.Exists(path); } }

        // The private browser profile is discarded on lock. Restore only
        // these device options, separately from account credentials.
        static bool Allowed(string name, string value)
        {
            if (name == "love-in-a-pop.message-style")
                return value != null && Regex.IsMatch(value, @"\A(doublepop|bubbles|crystal|bounce|spark|pulse|silent)\z");
            if (name == "love-in-a-pop.typing-style")
                return value != null && Regex.IsMatch(value, @"\A(soft|click_001|switch_001|tick_002|drop_002|glass_005|pluck_001)\z");
            return (name == "love-in-a-pop.sound" || name == "love-in-a-pop.typing-sound" ||
                    name == "auto-correct" || name == "spell-check") && (value == "on" || value == "off");
        }

        Fields ReadPreferences()
        {
            var safe = new Fields();
            try {
                if (File.Exists(preferences))
                    foreach (var item in json.Deserialize<Fields>(File.ReadAllText(preferences)))
                        if (Allowed(item.Key,item.Value as string)) safe[item.Key] = item.Value;
            } catch { /* Use defaults if a preference file is unreadable. */ }
            return safe;
        }

        public string Preferences { get { return json.Serialize(ReadPreferences()); } }
        public string AlertTone {
            get {
                var prefs = ReadPreferences();
                object value;
                if (prefs.TryGetValue("love-in-a-pop.sound",out value) && (string)value == "off") return "silent";
                return prefs.TryGetValue("love-in-a-pop.message-style",out value) ? (string)value : "doublepop";
            }
        }

        static string Field(Fields input, string key, string pattern)
        {
            var value = input[key] as string;
            if (value == null || !Regex.IsMatch(value, @"\A" + pattern + @"\z")) throw new InvalidDataException();
            return value;
        }

        public Fields Read()
        {
            if (!Remembered) return new Fields();
            byte[] buffer = ProtectedData.Unprotect(File.ReadAllBytes(path), null, DataProtectionScope.CurrentUser);
            try { return json.Deserialize<Fields>(Encoding.UTF8.GetString(buffer)); }
            finally { Array.Clear(buffer, 0, buffer.Length); }
        }

        void Save(Fields fields)
        {
            byte[] buffer = Encoding.UTF8.GetBytes(json.Serialize(fields));
            try
            {
                byte[] box = ProtectedData.Protect(buffer, null, DataProtectionScope.CurrentUser);
                File.WriteAllBytes(path + ".new", box);
                if (Remembered) File.Replace(path + ".new", path, null);
                else File.Move(path + ".new", path);
            }
            finally { Array.Clear(buffer, 0, buffer.Length); }
        }

        public string Handle(string message)
        {
            int seq = 0;
            try
            {
                if (message == null || message.Length > 1024) return null;
                var input = json.Deserialize<Fields>(message);
                string op = (string)input["op"];
                if (op == "guide") { File.WriteAllText(guide, "yes"); return null; }
                if (op == "preference") {
                    string name = input["name"] as string, value = input["value"] as string;
                    if (!Allowed(name,value)) return null;
                    var prefs = ReadPreferences();
                    prefs[name] = value;
                    File.WriteAllText(preferences,json.Serialize(prefs));
                    return null;
                }
                seq = (int)input["seq"];
                if (seq < 1) return null;
                switch (op)
                {
                    case "read":
                        return json.Serialize(new { seq, ok = true, profile = Read() });
                    case "save":
                        Save(new Fields {
                            {"nickname", Field(input, "nickname", "[a-z0-9_.-]{3,24}")},
                            {"id", Field(input, "id", Id)}, {"login", Field(input, "login", Id)},
                            {"bookmarkKey", Field(input, "bookmarkKey", "[A-Za-z0-9_-]{43}")}
                        });
                        break;
                    case "last":
                        var fields = Read();
                        if ((string)fields["id"] != Field(input, "id", Id)) throw new InvalidDataException();
                        fields["last"] = Field(input, "room", Id);
                        Save(fields);
                        break;
                    case "clear":
                        File.Delete(path);
                        File.Delete(path + ".new");
                        break;
                    default: return null;
                }
                return json.Serialize(new { seq, ok = true });
            }
            catch { return json.Serialize(new { seq, ok = false }); }
        }
    }
}
