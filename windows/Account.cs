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

        internal Account(string directory)
        {
            Directory.CreateDirectory(directory);
            path = Path.Combine(directory, "account.dat");
            guide = Path.Combine(directory, "guide.seen");
        }

        public bool GuideSeen { get { return File.Exists(guide); } }
        public bool Remembered { get { return File.Exists(path); } }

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
