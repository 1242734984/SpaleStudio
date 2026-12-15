use std::collections::{HashMap};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Identity { pub cli: String, pub process: String }
#[derive(Clone, Debug, Default, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Remote {
    pub kind: &'static str,
    pub process_id: String,
    pub host: Option<String>,
    pub user: Option<String>,
    pub port: Option<u16>,
    pub address: Option<String>,
    /// How that ssh got there beyond the address: its `-i`, `-J` and `-F`. Kept on this side only, for the
    /// app's own visit to a computer that is not saved here.
    #[serde(skip)]
    pub identity: Option<String>,
    #[serde(skip)]
    pub jump: Option<String>,
    #[serde(skip)]
    pub config: Option<String>,
    /// The agent the command given to that ssh starts on the other computer (`ssh lab-pc -t codex -p work`), and
    /// what that command named for its run: the tile knows it without anything being typed at a prompt.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agent: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub launch: Option<Launch>,
}
/// What an agent's own command line named for this one run, of the things a chat face shows: the Codex profile
/// it was started on, and a model or effort given to it there. Nothing else of the command line is kept, but
/// whether it was started where its saved settings are not (`elsewhere`: through `sudo`, or with a variable set
/// that moves them). `started` is when the process of an agent on this computer started, in milliseconds since
/// 1970 by this computer's clock: an answer written before it says what an earlier run was on.
#[derive(Clone, Debug, Default, PartialEq, Eq, serde::Serialize)]
pub struct Launch {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub profile: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub effort: Option<String>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub elsewhere: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub started: Option<u64>,
}
#[derive(Clone, Debug)]
pub struct Process {
    pub pid: u32, pub parent: u32, pub generation: Option<u64>,
    pub cli: Option<String>, pub shell: bool, pub uncertain: bool,
    pub remote: Option<Remote>,
    pub launch: Option<Launch>,
}
#[derive(Clone, Default)]
pub struct Processes { pub complete: bool, pub rows: Vec<Process> }
#[derive(Clone, Default, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct State {
    pub state: &'static str,
    pub cli_id: Option<String>,
    pub process_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub remote: Option<Option<Remote>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub launch: Option<Launch>,
}
impl State {
    fn plain(state: &'static str) -> Self { Self { state, ..Default::default() } }
    fn agent(i: &Identity) -> Self { Self { state:"agent", cli_id:Some(i.cli.clone()),process_id:Some(i.process.clone()),remote:None,launch:None } }
}
#[derive(Default)]
pub struct Tracker { current: Option<Identity>, observed_agent: bool, invalid_history: bool, invalid_saved_history: bool, pub last: Option<State> }
impl Tracker {
    pub fn history_valid(&self) -> bool { !self.invalid_history }
    pub fn current_cli(&self) -> Option<&str> { self.current.as_ref().map(|i| i.cli.as_str()) }
    pub fn saved_history_valid(&self) -> bool { !self.invalid_saved_history }
    pub fn invalidate_history(&mut self) { self.invalid_history = true; self.invalid_saved_history = true; }
    pub fn observe(&mut self, root: Option<u32>, ended: bool, expected: Option<&str>, processes: &Processes) -> State {
        let mut next = if ended { State::plain("ended") } else {
            self.classify(root, expected, processes)
        };
        next.remote = if ended || next.state=="agent" { Some(None) } else { typed_remote(root, processes) };
        if next.state=="agent" {
            next.launch = next.process_id.as_deref().and_then(|id| processes.rows.iter()
                .find(|p| p.generation.is_some_and(|generation| format!("{}:{generation}",p.pid)==id)))
                .and_then(|p| {
                    let mut launch=p.launch.clone().unwrap_or_default();
                    launch.started=p.generation.and_then(unix_ms);
                    (launch!=Launch::default()).then_some(launch)
                });
        }
        self.last = Some(next.clone());
        next
    }
    fn classify(&mut self, root: Option<u32>, expected: Option<&str>, processes: &Processes) -> State {
        if !processes.complete { return State::plain("unknown"); }
        let Some(root) = root else { return State::plain("unknown"); };
        let Some(root_process) = processes.rows.iter().find(|p|p.pid==root) else { return State::plain("unknown"); };
        if root_process.generation.is_none() { return State::plain("unknown"); }
        let depths = descendants(&processes.rows, &[root]);
        let mut candidates = Vec::new();
        let mut uncertain = false;
        let mut uncertain_depth = usize::MAX;
        for p in &processes.rows {
            let Some(depth) = depths.get(&p.pid) else { continue; };
            uncertain |= p.uncertain;
            if p.uncertain { uncertain_depth=uncertain_depth.min(*depth); }
            if let Some(cli) = &p.cli {
                let Some(generation) = p.generation else { uncertain=true; continue; };
                candidates.push((*depth,Identity { cli:cli.clone(),process:format!("{}:{}",p.pid,generation) }));
            }
        }
        if let Some(current) = &self.current {
            if candidates.iter().any(|(_,i)|i==current) { return State::agent(current); }
        }
        candidates.sort_by_key(|(depth,_)|*depth);
        if let Some((depth,next)) = candidates.first() {
            if uncertain_depth <= *depth || candidates.iter().filter(|(d,_)|d==depth).count()!=1 { return State::plain("unknown"); }
            if self.current.as_ref().is_some_and(|old| old!=next)
                || (self.observed_agent && self.current.is_none())
                || expected != Some(next.cli.as_str()) { self.invalidate_history(); }
            self.current=Some(next.clone()); self.observed_agent=true;
            return State::agent(next);
        }
        if uncertain || !root_process.shell { return State::plain("unknown"); }
        if expected.is_some() && !self.observed_agent { return State::plain("unknown"); }
        if self.current.take().is_some() { self.invalid_history=true; }
        State { state:"shell", cli_id:None, process_id:root_process.generation.map(|generation|format!("{root}:{generation}")),remote:None,launch:None }
    }
}

fn typed_remote(root: Option<u32>, processes: &Processes) -> Option<Option<Remote>> {
    if !processes.complete { return None; }
    let root = root?;
    processes.rows.iter().find(|p|p.pid==root)?.generation?;
    let depths = descendants(&processes.rows, &[root]);
    let by_pid: HashMap<u32,&Process> = processes.rows.iter().map(|p|(p.pid,p)).collect();
    let typed = |p: &Process| {
        let mut at = p;
        for _ in 0..64 {
            if at.pid==root { return true; }
            let Some(parent) = by_pid.get(&at.parent).copied().filter(|parent|parent.shell && depths.contains_key(&parent.pid)) else { return false; };
            at = parent;
        }
        false
    };
    Some(processes.rows.iter()
        .filter(|p|p.remote.is_some() && depths.contains_key(&p.pid) && typed(p))
        .min_by_key(|p|depths[&p.pid]).and_then(|p|p.remote.clone()))
}

fn descendants(rows: &[Process], roots: &[u32]) -> HashMap<u32,usize> {
    let generations: HashMap<_,_> = rows.iter().filter_map(|p|p.generation.map(|g|(p.pid,g))).collect();
    let mut children: HashMap<u32,Vec<u32>>=HashMap::new();
    for p in rows {
        let stale=p.generation.zip(generations.get(&p.parent).copied())
            .is_some_and(|(child,parent)|child<parent);
        if p.parent!=p.pid && !stale { children.entry(p.parent).or_default().push(p.pid); }
    }
    let mut depths=HashMap::new();
    let mut queue: Vec<_>=roots.iter().map(|pid|(*pid,0)).collect();
    while let Some((pid,depth))=queue.pop() {
        if depths.contains_key(&pid) { continue; }
        depths.insert(pid,depth);
        if let Some(ids)=children.get(&pid) { queue.extend(ids.iter().map(|id|(*id,depth+1))); }
    }
    depths
}

fn binary(name: &str) -> Option<&'static str> {
    let name=name.rsplit(['/', '\\']).next().unwrap_or("");
    let name=name.strip_suffix(".exe").unwrap_or(name);
    match name {
        "claude"=>Some("claude"), "codex"=>Some("codex"), "opencode"=>Some("opencode"),
        "kimi"=>Some("kimi"), "grok"=>Some("grok-build"), "agy"=>Some("antigravity"),
        "gemini"=>Some("gemini"), "aider"=>Some("aider"), "cline"=>Some("cline"),
        "qwen"|"qwen-coder"=>Some("qwen-coder"), "cursor-agent"=>Some("cursor"),
        "droid"=>Some("droid"), "copilot"=>Some("copilot"), _=>None,
    }
}
fn shell(name: &str) -> bool {
    matches!(name,"cmd.exe"|"powershell.exe"|"pwsh.exe"|"bash.exe"|"sh.exe"|"cmd"|"powershell"|"pwsh"|"bash"|"sh"|"zsh"|"fish")
}
fn wrapper(name: &str) -> bool { matches!(name,"node.exe"|"node"|"python.exe"|"python3.exe"|"python"|"python3"|"uv.exe"|"uv") }

fn wrapper_cli(name: &str, line: &str) -> Option<&'static str> {
    let args=command_words(line)?;
    if name.starts_with("python") && args.get(1).map(String::as_str)==Some("-m") {
        return match args.get(2)?.as_str() { "kimi_cli"=>Some("kimi"),"aider"=>Some("aider"),_=>None };
    }
    if !name.starts_with("node") { return None; }
    let script=args.get(1)?.replace('\\',"/").to_ascii_lowercase();
    if script.starts_with('-') { return None; }
    [
        ("/@anthropic-ai/claude-code/cli.js","claude"),
        ("/@openai/codex/bin/codex.js","codex"),
        ("/opencode-ai/bin/opencode","opencode"),
        ("/@google/gemini-cli/dist/index.js","gemini"),
        ("/@qwen-code/qwen-code/dist/index.js","qwen-coder"),
        ("/@cline/cli/dist/index.js","cline"),
        ("/cline/bin/cline","cline"),
        ("/@qwen-code/qwen-code/cli-entry.js","qwen-coder"),
        ("/@github/copilot/index.js","copilot"),
        ("/@vibe-kit/grok-cli/dist/index.js","grok-build"),
    ].iter().find_map(|(suffix,cli)|script.ends_with(suffix).then_some(*cli))
}
fn command_words(line: &str) -> Option<Vec<String>> { words(line, 4) }
fn words(line: &str, most: usize) -> Option<Vec<String>> {
    if line.len()>65_536 { return None; }
    let mut words=Vec::new(); let mut word=String::new(); let mut quoted=false;
    for ch in line.chars() {
        if ch=='"' { quoted=!quoted; }
        else if ch.is_whitespace() && !quoted { if !word.is_empty() { words.push(std::mem::take(&mut word)); if words.len()>=most { return Some(words); } } }
        else { word.push(ch); }
    }
    if quoted { return None; }
    if !word.is_empty() { words.push(word); }
    Some(words)
}

/// The CLIs whose command line can name a profile, a model or an effort for the one run.
fn names_its_run(cli: &str) -> bool { matches!(cli,"codex"|"claude") }

/// What an agent's command line names for its run. Codex: `-p`/`--profile`, `-m`/`--model`, and `-c`/`--config`
/// with `model=` or `model_reasoning_effort=`. Claude Code: `--model` and `--effort`. The last one of each wins,
/// as it does for the CLI, and nothing after a lone `--` is an option. `line` is a process's own command line.
pub fn launch_of(cli: &str, line: &str) -> Option<Launch> { launch_in(cli, &words(line, 512)?) }

/// The CLIs a package runner starts (`npx @openai/codex`), by the package names they are installed as.
const PACKAGES: &[(&str, &str)] = &[
    ("@anthropic-ai/claude-code","claude"), ("@openai/codex","codex"), ("opencode-ai","opencode"),
    ("@google/gemini-cli","gemini"), ("@qwen-code/qwen-code","qwen-coder"), ("cline","cline"), ("@cline/cli","cline"),
    ("@github/copilot","copilot"), ("@vibe-kit/grok-cli","grok-build"),
];
/// The variables that move where a CLI keeps its saved settings (`clidefaults.rs` reads them): an agent started
/// with one of them set keeps its settings where a visit does not look.
const SETTINGS_HOMES: &[&str] = &["HOME","USERPROFILE","CLAUDE_CONFIG_DIR","CODEX_HOME","OPENCODE_CONFIG_DIR","XDG_CONFIG_HOME"];

/// A command line as a shell splits it: its commands, split at `;`, `&&`, `||`, `|`, `&` (not the one of a
/// redirection such as `2>&1`) and line ends, each as its words. Quotes group and are not part of a word, a `#`
/// that starts a word starts a comment, and nothing else is special: a backslash stays, for Windows paths. None
/// when a quote is left open. `src/renderer/lib/agent-launch.ts` splits the same way.
fn shell_commands(line: &str) -> Option<Vec<Vec<String>>> {
    let chars: Vec<char>=line.chars().collect();
    if chars.len()>8192 { return None; }
    let (mut commands, mut words, mut word)=(Vec::new(), Vec::<String>::new(), String::new());
    let (mut quote, mut started)=(None::<char>, false);
    let end_word=|words:&mut Vec<String>,word:&mut String,started:&mut bool| { if !word.is_empty() || *started { words.push(std::mem::take(word)); } *started=false; };
    let mut at=0;
    while at<chars.len() {
        let ch=chars[at];
        if let Some(open)=quote { if ch==open { quote=None; } else { word.push(ch); } at+=1; continue; }
        let joined=ch=='&' && (at>0 && matches!(chars[at-1],'>'|'<') || chars.get(at+1)==Some(&'>'));
        if ch=='"' || ch=='\'' { quote=Some(ch); started=true; }
        else if matches!(ch,';'|'|'|'&'|'\n') && !joined {
            end_word(&mut words,&mut word,&mut started);
            if !words.is_empty() { commands.push(std::mem::take(&mut words)); }
        }
        else if ch.is_whitespace() { end_word(&mut words,&mut word,&mut started); }
        else if ch=='#' && word.is_empty() && !started { while at+1<chars.len() && chars[at+1]!='\n' { at+=1; } }
        else { word.push(ch); }
        at+=1;
    }
    if quote.is_some() { return None; }
    end_word(&mut words,&mut word,&mut started);
    if !words.is_empty() { commands.push(words); }
    Some(commands)
}

/// The name a word runs as a program: its last path part, in lower case, without a Windows program's extension.
/// A variable or an assignment (`$env:X=C:\tools\codex`) runs nothing.
fn program(word: &str) -> String {
    if word.starts_with('$') || word.contains('=') { return String::new(); }
    let name=word.rsplit(['/', '\\']).next().unwrap_or("").to_ascii_lowercase();
    for extension in [".exe",".cmd",".bat",".ps1"] { if let Some(stem)=name.strip_suffix(extension) { return stem.to_string(); } }
    name
}
/// The variable a word sets, when it is an assignment (`NAME=value`).
fn assigned(word: &str) -> Option<&str> {
    let (name,_)=word.split_once('=')?;
    let mut chars=name.chars();
    (chars.next().is_some_and(|c|c.is_ascii_alphabetic()||c=='_') && chars.all(|c|c.is_ascii_alphanumeric()||c=='_')).then_some(name)
}
fn settings_home(name: &str) -> bool { SETTINGS_HOMES.contains(&name.to_ascii_uppercase().as_str()) }

/// Past the options of a program that runs another (`sudo -u bob`), to where that other one is named. `long` and
/// `short` are the options that take a value; one of `stop_short` or `stop_long` means nothing is run at all
/// (`sudo -l`, `command -v`).
fn past_options(words: &[String], mut at: usize, long: &[&str], short: &str, stop_short: &str, stop_long: &[&str]) -> Option<usize> {
    while let Some(word)=words.get(at) {
        if word=="--" { return Some(at+1); }
        if !word.starts_with('-') { break; }
        at+=1;
        if let Some(rest)=word.strip_prefix("--") {
            let (name,joined)=rest.split_once('=').map_or((rest,false),|(name,_)|(name,true));
            if stop_long.contains(&name) { return None; }
            if !joined && long.contains(&name) { at+=1; }
            continue;
        }
        let flags: Vec<char>=word[1..].chars().collect();
        for (index,flag) in flags.iter().enumerate() {
            if stop_short.contains(*flag) { return None; }
            if short.contains(*flag) { if index+1==flags.len() { at+=1; } break; }
        }
    }
    Some(at)
}
/// Past a package runner's own options: where the package it runs is named, and whether `-p`/`--package` named it
/// already (then what follows is the program of that package).
fn past_runner(words: &[String], mut at: usize, long: &[&str], short: &str) -> Option<(usize, bool)> {
    let mut packaged=false;
    while let Some(word)=words.get(at) {
        if word=="--" { at+=1; break; }
        if !word.starts_with('-') { break; }
        at+=1;
        if let Some(rest)=word.strip_prefix("--") {
            let (name,joined)=rest.split_once('=').map_or((rest,false),|(name,_)|(name,true));
            if long.contains(&name) { packaged|=name=="package"; if !joined { at+=1; } }
            continue;
        }
        let flags: Vec<char>=word[1..].chars().collect();
        for (index,flag) in flags.iter().enumerate() {
            if short.contains(*flag) { packaged|=*flag=='p'; if index+1==flags.len() { at+=1; } break; }
        }
    }
    (at<words.len()).then_some((at,packaged))
}
/// The CLI a package runner's package is: by its package name with any `@version` taken off, or by its program's
/// name when it is not a scoped package.
fn package_cli(word: &str) -> Option<&'static str> {
    let from=usize::from(word.starts_with('@'));
    let name=match word[from..].find('@') { Some(at)=>&word[..from+at], None=>word };
    PACKAGES.iter().find(|(package,_)|name.eq_ignore_ascii_case(package)).map(|(_,cli)|*cli)
        .or_else(|| if name.contains(['/', '\\']) { None } else { binary(&program(name)) })
}

/// The agent one command starts, the place of its program among the words, and whether it was started where its
/// saved settings are not.
fn agent_in(words: &[String]) -> Option<(&'static str, usize, bool)> {
    let mut at=0;
    let mut elsewhere=false;
    loop {
        let word=words.get(at)?;
        if let Some(name)=assigned(word) { elsewhere|=settings_home(name); at+=1; continue; }
        let name=program(word);
        if let Some(cli)=binary(&name) { return Some((cli,at,elsewhere)); }
        at=match name.as_str() {
            "env" => past_options(words,at+1,&["unset","chdir","split-string"],"uCS","",&[])?,
            "sudo" => {
                elsewhere=true;
                past_options(words,at+1,&["user","group","prompt","chdir","close-from","role","type","command-timeout","other-user","login-class","host"],
                    "ugpCDrtTU","elvVKh",&["help","list","edit","validate","version","remove-timestamp"])?
            }
            "command" => past_options(words,at+1,&[],"","vV",&[])?,
            "exec" => past_options(words,at+1,&[],"a","",&[])?,
            "nohup" | "winpty" => past_options(words,at+1,&[],"","",&[])?,
            "time" => past_options(words,at+1,&["format","output"],"fo","",&[])?,
            "nice" => past_options(words,at+1,&["adjustment"],"n","",&[])?,
            "npx" | "bunx" | "pnpm" | "yarn" => {
                let (long,short): (&[&str],&str)=match name.as_str() {
                    "npx" => (&["package","call","workspace"],"pcw"),
                    "bunx" => (&["package"],"p"),
                    _ => {
                        let sub=past_options(words,at+1,&["dir","filter","cwd"],"CF","",&[])?;
                        match (name.as_str(),words.get(sub)?.as_str()) {
                            ("pnpm","exec") => { at=past_options(words,sub+1,&["resume-from","filter","dir"],"CF","",&[])?; continue; }
                            ("pnpm","dlx") => { at=sub; (&["package","allow-build"],"") }
                            ("yarn","dlx") => { at=sub; (&["package"],"p") }
                            _ => return None,
                        }
                    }
                };
                let (next,packaged)=past_runner(words,at+1,long,short)?;
                if packaged { next } else { return package_cli(&words[next]).map(|cli|(cli,next,elsewhere)); }
            }
            _ => return None,
        };
    }
}
/// A command that sets, for the commands after it on the line, a variable that moves where saved settings are:
/// `export HOME=…`, `set CODEX_HOME=…` (cmd), `$env:CODEX_HOME=…` (PowerShell), or assignments alone.
fn sets_settings_home(words: &[String]) -> bool {
    let Some(first)=words.first() else { return false };
    let first=first.to_ascii_lowercase();
    if words.iter().all(|word|assigned(word).is_some()) { return words.iter().filter_map(|word|assigned(word)).any(settings_home); }
    if first=="export" || first=="set" { return words[1..].iter().filter_map(|word|assigned(word)).any(settings_home); }
    first.strip_prefix("$env:").is_some_and(|rest|settings_home(rest.split('=').next().unwrap_or("")))
}

/// What a command line given to a shell starts, when that is an agent: the CLI, and what its command line named
/// for its run. The agent is the last command of the line that starts one. Words in front of its program that
/// only run it are read past: assignments (`A=b`), `env`, `sudo`, `command`, `exec`, `nohup`, `time`, `nice` and
/// `winpty` with their options, and the package runners `npx`, `bunx`, `pnpm dlx`/`exec` and `yarn dlx`. An agent
/// started through `sudo`, or with a variable set that moves its settings, is `elsewhere`. Typed commands are read
/// by the same rules in `agentOfCommand` (`src/renderer/lib/agent-launch.ts`); both walk
/// `scripts/agent-command-cases.json`.
pub fn command_agent(line: &str) -> Option<(&'static str, Option<Launch>)> {
    let mut found=None;
    let mut moved=false;
    for words in shell_commands(line)? {
        if let Some((cli,at,elsewhere))=agent_in(&words) {
            let mut launch=launch_in(cli,&words[at..]).unwrap_or_default();
            launch.elsewhere=elsewhere || moved;
            found=Some((cli,(launch!=Launch::default()).then_some(launch)));
        }
        moved|=sets_settings_home(&words);
    }
    found
}

/// What the words of one command, its program first, name for the run they start.
fn launch_in(cli: &str, words: &[String]) -> Option<Launch> {
    #[derive(Clone, Copy)]
    enum Says { Profile, Model, Effort, Config }
    const NAME: &str = "._:/@[]+-";
    let options: &[(&str, Says)] = match cli {
        "codex" => &[("-p",Says::Profile),("--profile",Says::Profile),("-m",Says::Model),("--model",Says::Model),("-c",Says::Config),("--config",Says::Config)],
        "claude" => &[("--model",Says::Model),("--effort",Says::Effort)],
        _ => return None,
    };
    let clean=|text:&str| text.trim().trim_matches(['"','\'','\\']).trim().to_string();
    let named=|text:&str,most:usize,extra:&str| {
        let text=clean(text);
        (text.len()<=most && text.chars().next().is_some_and(|c|c.is_ascii_alphanumeric())
            && text.chars().all(|c|c.is_ascii_alphanumeric()||extra.contains(c))).then_some(text)
    };
    let mut found=Launch::default();
    let mut at=1;
    while at<words.len() {
        let word=&words[at]; at+=1;
        if word=="--" { break; }
        let Some((says,attached))=options.iter().find_map(|(name,says)| {
            if word==name { return Some((*says,None)); }
            let rest=word.strip_prefix(name)?;
            if name.starts_with("--") { rest.strip_prefix('=').map(|value|(*says,Some(value.to_string()))) }
            else { Some((*says,Some(rest.strip_prefix('=').unwrap_or(rest).to_string()))) }
        }) else { continue; };
        let Some(value)=attached.or_else(|| { at+=1; words.get(at-1).cloned() }) else { break; };
        match says {
            Says::Profile => found.profile=named(&value,64,"._-"),
            Says::Model => found.model=named(&value,128,NAME),
            Says::Effort => found.effort=named(&value,128,NAME),
            Says::Config => if let Some((key,value))=value.split_once('=') {
                match clean(key).as_str() {
                    "model" => found.model=named(value,128,NAME),
                    "model_reasoning_effort" => found.effort=named(value,128,NAME),
                    _ => {}
                }
            },
        }
    }
    (found!=Launch::default()).then_some(found)
}

fn ssh(name: &str) -> bool { matches!(name,"ssh.exe"|"ssh") }

fn ssh_remote(line: &str) -> Option<Remote> {
    const TAKES_VALUE: &str = "bceilmopBDEFIJLOPQRSwW";
    let words=words(line, 256)?;
    let mut remote=Remote { kind:"ssh", ..Default::default() };
    // Where the command ssh is given to run there starts, after the destination.
    let mut command=None;
    let mut at=1;
    while at<words.len() {
        let word=&words[at]; at+=1;
        let Some(flags)=word.strip_prefix('-').filter(|flags|!flags.is_empty()) else {
            if remote.host.is_some() { command=Some(at-1); break; }
            ssh_destination(&mut remote,word)?; continue;
        };
        if flags=="-" {
            if remote.host.is_none() { ssh_destination(&mut remote,words.get(at)?)?; at+=1; }
            command=Some(at); break;
        }
        for (index,flag) in flags.char_indices() {
            if !TAKES_VALUE.contains(flag) { continue; }
            let attached=&flags[index+flag.len_utf8()..];
            let value=if attached.is_empty() { at+=1; words.get(at-1).cloned()? } else { attached.to_string() };
            match flag {
                'l' => { remote.user.get_or_insert(value); }
                'p' => { if remote.port.is_none() { remote.port=value.parse().ok(); } }
                'i' => { remote.identity.get_or_insert(value); }
                'J' => { remote.jump.get_or_insert(value); }
                'F' => { remote.config.get_or_insert(value); }
                'o' => if let Some((key,value))=value.split_once(['=',' ']) {
                    let value=value.trim().to_string();
                    if key.eq_ignore_ascii_case("user") { remote.user.get_or_insert(value); }
                    else if key.eq_ignore_ascii_case("port") && remote.port.is_none() { remote.port=value.parse().ok(); }
                    else if key.eq_ignore_ascii_case("identityfile") { remote.identity.get_or_insert(value); }
                    else if key.eq_ignore_ascii_case("proxyjump") { remote.jump.get_or_insert(value); }
                },
                _ => {}
            }
            break;
        }
    }
    remote.host.as_ref()?;
    let plain=|text:&str| text.len()<=64 && !text.chars().any(|c|c.is_control()||c.is_whitespace());
    remote.user=remote.user.filter(|user|!user.is_empty() && plain(user));
    let file=|text:&String| !text.is_empty() && text.len()<=1024 && !text.starts_with('-') && !text.chars().any(|c|c.is_control()||c=='"');
    remote.identity=remote.identity.filter(file);
    remote.config=remote.config.filter(file);
    remote.jump=remote.jump.filter(|jump|!jump.is_empty() && jump.len()<=255 && !jump.starts_with('-') && !jump.chars().any(|c|c.is_control()||c.is_whitespace()||c=='"'));
    // ssh joins the words of its command with spaces and the other computer's shell runs that line.
    if let Some((agent,launch))=command.filter(|from|*from<words.len()).and_then(|from|command_agent(&words[from..].join(" "))) {
        remote.agent=Some(agent.to_string());
        remote.launch=launch;
    }
    Some(remote)
}

/// When a process started, in milliseconds since 1970, from its creation time in 100 ns steps since 1601 (what a
/// generation is on Windows). None for a time before 1970, which no process here started at.
fn unix_ms(created: u64) -> Option<u64> { (created/10_000).checked_sub(11_644_473_600_000).filter(|ms|*ms>0) }
fn ssh_destination(remote: &mut Remote, word: &str) -> Option<()> {
    let mut rest=word.strip_prefix("ssh://").unwrap_or(word);
    let uri=rest.len()!=word.len();
    if let Some((user,host))=rest.rsplit_once('@') { remote.user.get_or_insert(user.to_string()); rest=host; }
    if uri {
        rest=rest.split('/').next().unwrap_or(rest);
        let (host,port)=match rest.strip_prefix('[').and_then(|inner|inner.split_once(']')) {
            Some((host,after)) => (host,after.strip_prefix(':')),
            None => match rest.rsplit_once(':') { Some((host,port)) if !host.contains(':') => (host,Some(port)), _ => (rest,None) },
        };
        if remote.port.is_none() { remote.port=port.and_then(|port|port.parse().ok()); }
        rest=host;
    }
    if rest.is_empty() || rest.len()>255 || rest.chars().any(|c|c.is_control()||c.is_whitespace()) { return None; }
    remote.host=Some(rest.to_string());
    Some(())
}

pub fn capture(roots: &[u32]) -> Processes {
    type Cache=Option<(Instant,Vec<u32>,Processes)>;
    static CACHE: OnceLock<Mutex<Cache>>=OnceLock::new();
    let mut roots=roots.to_vec(); roots.sort_unstable(); roots.dedup();
    let mut cache=CACHE.get_or_init(||Mutex::new(None)).lock().unwrap_or_else(|e|e.into_inner());
    if let Some((at,old,value))=&*cache { if old==&roots && at.elapsed()<Duration::from_millis(400) { return value.clone(); } }
    let value=platform_capture(&roots);
    *cache=Some((Instant::now(),roots,value.clone())); value
}
pub(crate) fn capture_for_input(roots: &[u32]) -> Processes { platform_capture(roots) }

#[cfg(windows)]
pub fn process_generation(pid:u32)->Option<u64> {
    use windows::Win32::Foundation::{CloseHandle,FILETIME};
    use windows::Win32::System::Threading::{OpenProcess,GetProcessTimes,PROCESS_QUERY_LIMITED_INFORMATION};
    unsafe {
        let handle=OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION,false,pid).ok()?;
        let(mut created,mut exit,mut kernel,mut user)=(FILETIME::default(),FILETIME::default(),FILETIME::default(),FILETIME::default());
        let ok=GetProcessTimes(handle,&mut created,&mut exit,&mut kernel,&mut user).is_ok();
        let _=CloseHandle(handle);
        ok.then_some(((created.dwHighDateTime as u64)<<32)|created.dwLowDateTime as u64)
    }
}
#[cfg(not(windows))]
pub fn process_generation(_pid:u32)->Option<u64> { None }

/// Waits for the ssh `pid` and says whether the other computer let it in: it ended well, or it is still connected
/// after `stays`, longer than a server keeps one that did not sign in. A password or host-key question left open
/// that long has lost its connection.
#[cfg(windows)]
pub(crate) fn ssh_got_in(pid:u32,generation:u64,stays:Duration)->bool {
    use windows::Win32::Foundation::{CloseHandle,WAIT_OBJECT_0,WAIT_TIMEOUT};
    use windows::Win32::System::Threading::{OpenProcess,WaitForSingleObject,GetExitCodeProcess,PROCESS_QUERY_LIMITED_INFORMATION,PROCESS_SYNCHRONIZE};
    unsafe {
        let Ok(handle)=OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION|PROCESS_SYNCHRONIZE,false,pid) else { return false; };
        // The handle holds the process, so its id cannot go to another one while this is checked and waited for.
        let mut code=1u32;
        let got_in=process_generation(pid)==Some(generation) && match WaitForSingleObject(handle,stays.as_millis() as u32) {
            WAIT_OBJECT_0 => GetExitCodeProcess(handle,&mut code).is_ok() && code==0,
            WAIT_TIMEOUT => tcp_peer(pid,None).is_some(),
            _ => false,
        };
        let _=CloseHandle(handle);
        got_in
    }
}
#[cfg(not(windows))]
pub(crate) fn ssh_got_in(_pid:u32,_generation:u64,_stays:Duration)->bool { false }

#[cfg(not(windows))]
fn platform_capture(_roots:&[u32])->Processes { Processes::default() }

#[cfg(windows)]
fn platform_capture(roots:&[u32])->Processes {
    use windows::Win32::Foundation::{CloseHandle,GetLastError,ERROR_NO_MORE_FILES,FILETIME,HANDLE};
    use windows::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot,Process32FirstW,Process32NextW,PROCESSENTRY32W,TH32CS_SNAPPROCESS};
    use windows::Win32::System::Threading::{OpenProcess,GetProcessTimes,PROCESS_QUERY_LIMITED_INFORMATION};
    use std::ffi::c_void;
    #[link(name="ntdll")]
    extern "system" { fn NtQueryInformationProcess(process:isize,class:u32,info:*mut c_void,len:u32,ret_len:*mut u32)->i32; }
    #[repr(C)] struct Unicode { length:u16, max:u16, data:*const u16 }
    unsafe fn command_line(handle:HANDLE)->Option<String> {
        let mut needed=0;
        let _=NtQueryInformationProcess(handle.0 as isize,60,std::ptr::null_mut(),0,&mut needed);
        if needed==0 || needed>65_536 { return None; }
        let mut buffer=vec![0usize; (needed as usize + std::mem::size_of::<usize>()-1)/std::mem::size_of::<usize>()];
        if NtQueryInformationProcess(handle.0 as isize,60,buffer.as_mut_ptr().cast(),needed,&mut needed)<0 { return None; }
        let value=&*buffer.as_ptr().cast::<Unicode>();
        let start=buffer.as_ptr() as usize; let end=start+buffer.len()*std::mem::size_of::<usize>();
        let ptr=value.data as usize; let len=value.length as usize;
        if len%2!=0 || ptr<start || ptr.checked_add(len).is_none_or(|n|n>end) { return None; }
        String::from_utf16(std::slice::from_raw_parts(value.data,len/2)).ok()
    }
    let mut names=HashMap::new(); let mut rows=Vec::new();
    unsafe {
        let Ok(snapshot)=CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS,0) else { return Processes::default(); };
        let mut entry=PROCESSENTRY32W { dwSize:std::mem::size_of::<PROCESSENTRY32W>() as u32,..Default::default() };
        if Process32FirstW(snapshot,&mut entry).is_err() { let _=CloseHandle(snapshot); return Processes::default(); }
        let complete=loop {
            let end=entry.szExeFile.iter().position(|c|*c==0).unwrap_or(entry.szExeFile.len());
            let name=String::from_utf16_lossy(&entry.szExeFile[..end]).to_ascii_lowercase();
            names.insert(entry.th32ProcessID,name);
            rows.push(Process {pid:entry.th32ProcessID,parent:entry.th32ParentProcessID,generation:None,cli:None,shell:false,uncertain:false,remote:None,launch:None});
            if rows.len()>=32_768 { break false; }
            if Process32NextW(snapshot,&mut entry).is_err() { break GetLastError()==ERROR_NO_MORE_FILES; }
        };
        let _=CloseHandle(snapshot);
        if !complete { return Processes::default(); }
        let owned=descendants(&rows,roots);
        if owned.len()>4096 { return Processes::default(); }
        rows.retain(|p|owned.contains_key(&p.pid));
        for p in &mut rows {
            let name=&names[&p.pid]; p.shell=shell(name); p.cli=binary(name).map(str::to_string);
            p.uncertain=wrapper(name) || matches!(name.as_str(),"wsl.exe"|"wslhost.exe");
            let Ok(handle)=OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION,false,p.pid) else { p.uncertain=true; continue; };
            let(mut created,mut exit,mut kernel,mut user)=(FILETIME::default(),FILETIME::default(),FILETIME::default(),FILETIME::default());
            if GetProcessTimes(handle,&mut created,&mut exit,&mut kernel,&mut user).is_ok() {
                p.generation=Some(((created.dwHighDateTime as u64)<<32)|created.dwLowDateTime as u64);
            } else { p.uncertain=true; }
            if wrapper(name) { if let Some(line)=command_line(handle) { p.cli=wrapper_cli(name,&line).map(str::to_string); if p.cli.is_some() { p.uncertain=false; } p.launch=p.cli.as_deref().and_then(|cli|launch_of(cli,&line)); } }
            else if let Some(cli)=p.cli.as_deref().filter(|cli|names_its_run(cli)) { p.launch=command_line(handle).and_then(|line|launch_of(cli,&line)); }
            if ssh(name) {
                if let Some(generation)=p.generation {
                    let mut remote=command_line(handle).and_then(|line|ssh_remote(&line)).unwrap_or(Remote { kind:"ssh", ..Default::default() });
                    remote.process_id=format!("{}:{}",p.pid,generation);
                    remote.address=ssh_peer(p.pid,generation,remote.port);
                    p.remote=Some(remote);
                }
            }
            let _=CloseHandle(handle);
        }
    }
    Processes {complete:true,rows}
}

#[cfg(windows)]
fn ssh_peer(pid:u32,generation:u64,port:Option<u16>)->Option<String> {
    static FOUND: OnceLock<Mutex<HashMap<(u32,u64),String>>>=OnceLock::new();
    let mut found=FOUND.get_or_init(Default::default).lock().unwrap_or_else(|e|e.into_inner());
    if let Some(address)=found.get(&(pid,generation)) { return Some(address.clone()); }
    let address=tcp_peer(pid,port)?;
    if found.len()>=64 { found.clear(); }
    found.insert((pid,generation),address.clone());
    Some(address)
}

#[cfg(windows)]
const TCP_ESTABLISHED:u32=5;
#[cfg(windows)]
unsafe fn tcp_table(family:u32)->Option<Vec<u32>> {
    use std::ffi::c_void;
    #[link(name="iphlpapi")]
    extern "system" { fn GetExtendedTcpTable(table:*mut c_void,size:*mut u32,order:i32,family:u32,class:u32,reserved:u32)->u32; }
    const OWNER_PID_CONNECTIONS:u32=4; const TOO_SMALL:u32=122;
    let mut size=0u32;
    GetExtendedTcpTable(std::ptr::null_mut(),&mut size,0,family,OWNER_PID_CONNECTIONS,0);
    for _ in 0..3 {
        if size==0 || size>16*1024*1024 { return None; }
        let mut words=vec![0u32;(size as usize+3)/4];
        match GetExtendedTcpTable(words.as_mut_ptr().cast(),&mut size,0,family,OWNER_PID_CONNECTIONS,0) {
            0 => return Some(words),
            TOO_SMALL => continue,
            _ => return None,
        }
    }
    None
}
#[cfg(windows)]
fn tcp_rows(words:&[u32],width:usize)->impl Iterator<Item=&[u32]> {
    let count=words.first().copied().unwrap_or(0) as usize;
    words.get(1..).unwrap_or(&[]).chunks_exact(width).take(count)
}

#[cfg(windows)]
pub fn local_port_owner(local_port:u16)->Option<u32> {
    let port_of=|word:u32| u16::from_be(word as u16);
    if let Some(words)=unsafe { tcp_table(2) } {
        if let Some(row)=tcp_rows(&words,6).find(|row|row[0]==TCP_ESTABLISHED && port_of(row[2])==local_port) { return Some(row[5]); }
    }
    if let Some(words)=unsafe { tcp_table(23) } {
        if let Some(row)=tcp_rows(&words,14).find(|row|row[12]==TCP_ESTABLISHED && port_of(row[5])==local_port) { return Some(row[13]); }
    }
    None
}
#[cfg(not(windows))]
pub fn local_port_owner(_local_port:u16)->Option<u32> { None }

#[cfg(windows)]
fn tcp_peer(pid:u32,port:Option<u16>)->Option<String> {
    use std::net::{IpAddr,Ipv4Addr,Ipv6Addr};
    const ESTABLISHED:u32=TCP_ESTABLISHED;
    let (table,rows)=(|family| unsafe { tcp_table(family) },tcp_rows);
    let port_of=|word:u32| u16::from_be(word as u16);
    let mut peers: Vec<(IpAddr,u16)>=Vec::new();
    if let Some(words)=table(2) {
        for row in rows(&words,6) {
            if row[0]==ESTABLISHED && row[5]==pid { peers.push((IpAddr::V4(Ipv4Addr::from(row[3].to_ne_bytes())),port_of(row[4]))); }
        }
    }
    if let Some(words)=table(23) {
        for row in rows(&words,14) {
            if row[12]!=ESTABLISHED || row[13]!=pid { continue; }
            let mut address=[0u8;16];
            for (index,word) in row[6..10].iter().enumerate() { address[index*4..index*4+4].copy_from_slice(&word.to_ne_bytes()); }
            peers.push((IpAddr::V6(Ipv6Addr::from(address)),port_of(row[11])));
        }
    }
    let wanted=port.unwrap_or(22);
    peers.iter().find(|(_,port)|*port==wanted)
        .or_else(||peers.iter().find(|(address,_)|!address.is_loopback()))
        .or(peers.first()).map(|(address,_)|address.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn p(pid:u32,parent:u32,cli:Option<&str>)->Process { Process {pid,parent,generation:Some(100+pid as u64),cli:cli.map(str::to_string),shell:cli.is_none(),uncertain:false,remote:None,launch:None} }
    fn ssh_at(pid:u32,parent:u32,host:&str)->Process {
        let mut process=p(pid,parent,None); process.shell=false;
        process.remote=Some(Remote { kind:"ssh",process_id:format!("{pid}:{}",100+pid),host:Some(host.into()),..Default::default() });
        process
    }
    fn remote_host(state:&State)->Option<Option<String>> { state.remote.as_ref().map(|remote|remote.as_ref().and_then(|remote|remote.host.clone())) }
    #[test] fn an_agents_command_line_says_the_profile_model_and_effort_of_its_run() {
        let says=|profile:Option<&str>,model:Option<&str>,effort:Option<&str>| Some(Launch {
            profile:profile.map(str::to_string),model:model.map(str::to_string),effort:effort.map(str::to_string),..Default::default() });
        assert_eq!(launch_of("codex","codex.exe -p work"),says(Some("work"),None,None));
        assert_eq!(launch_of("codex","codex.exe resume --last --profile=deep"),says(Some("deep"),None,None));
        assert_eq!(launch_of("codex","codex.exe -pfast -m=gpt-5.2-codex"),says(Some("fast"),Some("gpt-5.2-codex"),None));
        assert_eq!(launch_of("codex",r#""C:\Program Files\nodejs\node.exe" C:\npm\node_modules\@openai\codex\bin\codex.js -m gpt-5.2 -c "model_reasoning_effort=\"high\"""#),
            says(None,Some("gpt-5.2"),Some("high")));
        assert_eq!(launch_of("codex","codex.exe -c model=o3 --config model_reasoning_effort=low -c model=gpt-5.2"),says(None,Some("gpt-5.2"),Some("low")));
        assert_eq!(launch_of("claude","claude.exe --model opus --effort xhigh --resume abc"),says(None,Some("opus"),Some("xhigh")));
        assert_eq!(launch_of("claude","claude.exe --model=claude-opus-5-5[1m]"),says(None,Some("claude-opus-5-5[1m]"),None));
        // Claude Code's `-p` prints and its `-c` continues: neither names anything.
        assert_eq!(launch_of("claude","claude.exe -p hello -c"),None);
        // A value that is not a plain name, an option with nothing after it, and what follows `--`.
        assert_eq!(launch_of("codex","codex.exe -p ../../etc"),None);
        assert_eq!(launch_of("codex","codex.exe -p \"my profile\""),None);
        assert_eq!(launch_of("codex","codex.exe -m"),None);
        assert_eq!(launch_of("codex","codex.exe -- -m gpt-5.2"),None);
        assert_eq!(launch_of("codex","codex.exe \"switch to -m gpt-5.2\""),None);
        assert_eq!(launch_of("opencode","opencode.exe -m openai/gpt-5.2"),None);
        // Only the three names leave this side.
        assert_eq!(serde_json::to_value(says(Some("work"),None,None)).unwrap(),serde_json::json!({"profile":"work"}));
    }
    /// The cases both readers of a typed command line hold; the interface's check walks the same file.
    #[test] fn a_command_line_typed_to_a_shell_is_read_as_the_interface_reads_it() {
        let cases: Vec<serde_json::Value>=serde_json::from_str(include_str!("../../scripts/agent-command-cases.json")).unwrap();
        assert!(cases.len()>40);
        for case in cases {
            let line=case["command"].as_str().unwrap();
            let got=command_agent(line);
            let want_launch=case.get("launch").cloned().unwrap_or(serde_json::Value::Null);
            assert_eq!(got.as_ref().map(|(cli,_)|*cli),case["cli"].as_str(),"the agent of {line}");
            assert_eq!(got.and_then(|(_,launch)|launch).map(|launch|serde_json::to_value(launch).unwrap()).unwrap_or(serde_json::Value::Null),want_launch,"the launch of {line}");
        }
    }
    #[test] fn the_agent_a_terminal_runs_carries_what_its_command_line_named() {
        let mut agent=p(2,1,Some("codex"));
        agent.launch=launch_of("codex","codex.exe -p work");
        let processes=Processes { complete:true, rows:vec![p(1,0,None),agent] };
        let state=Tracker::default().observe(Some(1),false,Some("codex"),&processes);
        assert_eq!(state.state,"agent");
        assert_eq!(state.launch.and_then(|launch|launch.profile).as_deref(),Some("work"));
        let plain=Processes { complete:true, rows:vec![p(1,0,None),p(2,1,Some("codex"))] };
        assert!(Tracker::default().observe(Some(1),false,Some("codex"),&plain).launch.is_none());
    }
    #[test] fn an_agent_on_this_computer_says_when_its_process_started() {
        // 2026-01-01T00:00:00.001Z, as Windows keeps a process's creation time.
        let created=(1_767_225_600_000u64+11_644_473_600_000)*10_000+12_345;
        assert_eq!(unix_ms(created),Some(1_767_225_600_001));
        assert_eq!(unix_ms(102),None,"a time before 1970 is no start");
        let mut agent=p(2,1,Some("claude"));
        agent.generation=Some(created);
        let state=Tracker::default().observe(Some(1),false,Some("claude"),&ps(vec![p(1,0,None),agent.clone()]));
        assert_eq!(state.launch.as_ref().and_then(|launch|launch.started),Some(1_767_225_600_001));
        assert_eq!(serde_json::to_value(state.launch).unwrap(),serde_json::json!({"started":1_767_225_600_001u64}));
        agent.launch=launch_of("claude","claude.exe --model opus");
        let state=Tracker::default().observe(Some(1),false,Some("claude"),&ps(vec![p(1,0,None),agent]));
        assert_eq!(serde_json::to_value(state.launch).unwrap(),serde_json::json!({"model":"opus","started":1_767_225_600_001u64}));
    }
    #[test] fn the_command_given_to_ssh_says_the_agent_it_starts_there() {
        let r=ssh_remote("ssh lab-pc -t codex -p work").unwrap();
        assert_eq!((r.host.as_deref(),r.agent.as_deref()),(Some("lab-pc"),Some("codex")));
        assert_eq!(r.launch.and_then(|launch|launch.profile).as_deref(),Some("work"));
        let r=ssh_remote(r#"ssh.exe me@lab-pc "cd proj && codex -m gpt-5.2""#).unwrap();
        assert_eq!((r.user.as_deref(),r.agent.as_deref()),(Some("me"),Some("codex")));
        assert_eq!(r.launch.and_then(|launch|launch.model).as_deref(),Some("gpt-5.2"));
        let r=ssh_remote("ssh -t lab-pc sudo -u bob claude --model opus").unwrap();
        assert_eq!(serde_json::to_value(&r).unwrap()["launch"],serde_json::json!({"model":"opus","elsewhere":true}));
        assert_eq!(serde_json::to_value(&r).unwrap()["agent"],"claude");
        let r=ssh_remote("ssh -- lab-pc npx -y @anthropic-ai/claude-code").unwrap();
        assert_eq!((r.agent.as_deref(),r.launch),(Some("claude"),None));
        // A command that starts no agent, and an ssh given no command, say nothing of one.
        assert_eq!(ssh_remote("ssh lab-pc ls -l codex").unwrap().agent,None);
        assert_eq!(ssh_remote("ssh -p 2222 lab-pc").unwrap().agent,None);
        assert_eq!(ssh_remote("ssh -p 2222 lab-pc").unwrap().port,Some(2222));
    }
    #[cfg(windows)]
    #[test] fn an_ssh_got_in_when_it_ended_well_or_is_still_connected() {
        let run=|line:&str| std::process::Command::new("cmd.exe").args(["/d","/c",line]).stdout(std::process::Stdio::null()).spawn().unwrap();
        for (line,expected) in [("exit 0",true),("exit 255",false),("exit 1",false)] {
            let mut child=run(line);
            let started=process_generation(child.id()).expect("a child that is held keeps its id");
            assert!(!ssh_got_in(child.id(),started+1,Duration::from_secs(10)),"another process with that id");
            assert_eq!(ssh_got_in(child.id(),started,Duration::from_secs(10)),expected,"{line}");
            child.wait().unwrap();
        }
        let mut waiting=std::process::Command::new("ping.exe").args(["-n","30","127.0.0.1"]).stdout(std::process::Stdio::null()).spawn().unwrap();
        let started=process_generation(waiting.id()).unwrap();
        assert!(!ssh_got_in(waiting.id(),started,Duration::from_millis(200)),"still running, but connected to nothing");
        waiting.kill().unwrap(); waiting.wait().unwrap();
    }
    #[test] fn ssh_line_keeps_how_it_got_there_on_this_side_only() {
        let r=ssh_remote(r#"ssh -i "C:\Users\me\my key" -J hop@jump.example:2200 -F C:\Users\me\.ssh\other box"#).unwrap();
        assert_eq!((r.identity.as_deref(),r.jump.as_deref(),r.config.as_deref()),(Some(r"C:\Users\me\my key"),Some("hop@jump.example:2200"),Some(r"C:\Users\me\.ssh\other")));
        let r=ssh_remote("ssh -o IdentityFile=~/.ssh/work -oProxyJump=jump box").unwrap();
        assert_eq!((r.identity.as_deref(),r.jump.as_deref()),(Some("~/.ssh/work"),Some("jump")));
        // The first one given is the one ssh used, and nothing that could be read as an option is kept.
        let r=ssh_remote("ssh -i first -i second -J -oProxyCommand=x box").unwrap();
        assert_eq!((r.identity.as_deref(),r.jump.as_deref(),r.host.as_deref()),(Some("first"),None,Some("box")));
        let sent=serde_json::to_value(ssh_remote("ssh -i key -J jump -F config me@box").unwrap()).unwrap();
        assert_eq!(sent,serde_json::json!({"kind":"ssh","processId":"","host":"box","user":"me","port":null,"address":null}));
    }
    #[test] fn ssh_line_keeps_only_destination_user_and_port() {
        let r=ssh_remote("ssh alex@100.64.10.30").unwrap();
        assert_eq!((r.user.as_deref(),r.host.as_deref(),r.port),(Some("alex"),Some("100.64.10.30"),None));
        let r=ssh_remote(r#""C:\Windows\System32\OpenSSH\ssh.exe" -i "C:\Users\me\my key" -p 2222 -o StrictHostKeyChecking=no example-pc claude --resume"#).unwrap();
        assert_eq!((r.user.as_deref(),r.host.as_deref(),r.port),(None,Some("example-pc"),Some(2222)));
        let r=ssh_remote("ssh example-pc -l root -p22 ls -l other@elsewhere").unwrap();
        assert_eq!((r.user.as_deref(),r.host.as_deref(),r.port),(Some("root"),Some("example-pc"),Some(22)));
        assert_eq!(ssh_remote("ssh -l first second@box").unwrap().user.as_deref(),Some("first"));
        assert_eq!(ssh_remote("ssh second@box -l later").unwrap().user.as_deref(),Some("second"));
        let r=ssh_remote("ssh -tt -vvAp 2200 -o User=deploy -J jump.example box").unwrap();
        assert_eq!((r.user.as_deref(),r.host.as_deref(),r.port),(Some("deploy"),Some("box"),Some(2200)));
        let r=ssh_remote("ssh ssh://me@[fe80::1]:2022/").unwrap();
        assert_eq!((r.user.as_deref(),r.host.as_deref(),r.port),(Some("me"),Some("fe80::1"),Some(2022)));
        assert_eq!(ssh_remote("ssh me@fe80::1").unwrap().host.as_deref(),Some("fe80::1"));
        assert_eq!(ssh_remote("ssh -- box").unwrap().host.as_deref(),Some("box"));
        assert!(ssh_remote("ssh -V").is_none());
        assert!(ssh_remote("ssh -p").is_none());
        assert!(ssh_remote(r#"ssh "unterminated"#).is_none());
    }
    #[test] fn typed_ssh_makes_the_shell_remote_and_its_end_makes_it_local() {
        let mut t=Tracker::default();
        let there=t.observe(Some(1),false,None,&ps(vec![p(1,0,None),ssh_at(2,1,"example-pc")]));
        assert_eq!(there.state,"shell");
        assert_eq!(remote_host(&there),Some(Some("example-pc".into())));
        let back=t.observe(Some(1),false,None,&ps(vec![p(1,0,None)]));
        assert_eq!(remote_host(&back),Some(None));
        let nested=t.observe(Some(1),false,None,&ps(vec![p(1,0,None),p(2,1,None),ssh_at(3,2,"example-pc")]));
        assert_eq!(remote_host(&nested),Some(Some("example-pc".into())));
    }
    #[test] fn ssh_started_by_a_program_is_not_the_tile() {
        let mut git=p(2,1,None); git.shell=false;
        let state=Tracker::default().observe(Some(1),false,None,&ps(vec![p(1,0,None),git,ssh_at(3,2,"github.com")]));
        assert_eq!(remote_host(&state),Some(None));
        let state=Tracker::default().observe(Some(1),false,None,&ps(vec![p(1,0,None),p(2,1,Some("claude")),p(3,2,None),ssh_at(4,3,"example-pc")]));
        assert_eq!(state.state,"agent");
        assert_eq!(remote_host(&state),Some(None));
    }
    #[test] fn a_scan_that_could_not_tell_says_nothing_about_ssh() {
        let mut t=Tracker::default();
        t.observe(Some(1),false,None,&ps(vec![p(1,0,None),ssh_at(2,1,"example-pc")]));
        assert_eq!(t.observe(Some(1),false,None,&Processes::default()).remote,None);
        assert_eq!(t.observe(Some(1),true,None,&Processes::default()).remote,Some(None));
    }
    #[cfg(windows)]
    #[test] fn the_far_end_of_a_connection_is_read_from_the_system() {
        let listener=std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port=listener.local_addr().unwrap().port();
        let _client=std::net::TcpStream::connect(("127.0.0.1",port)).unwrap();
        let _served=listener.accept().unwrap();
        assert_eq!(tcp_peer(std::process::id(),Some(port)).as_deref(),Some("127.0.0.1"));
        assert_eq!(tcp_peer(0xFFFF_FFF0,Some(port)),None);
    }
    #[cfg(windows)]
    #[test] fn the_process_a_connection_leaves_from_is_found_by_its_port() {
        let listener=std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let client=std::net::TcpStream::connect(listener.local_addr().unwrap()).unwrap();
        let _served=listener.accept().unwrap();
        assert_eq!(local_port_owner(client.local_addr().unwrap().port()),Some(std::process::id()));
    }
    fn ps(rows:Vec<Process>)->Processes { Processes {complete:true,rows} }
    #[test] fn delayed_start_and_failed_query_never_demote() {
        let mut t=Tracker::default(); let shell=ps(vec![p(1,0,None)]);
        assert_eq!(t.observe(Some(1),false,Some("claude"),&shell).state,"unknown");
        assert_eq!(t.observe(Some(1),false,None,&Processes::default()).state,"unknown");
        assert_eq!(t.observe(Some(1),true,Some("claude"),&Processes::default()).state,"ended");
    }
    #[test] fn task_interrupt_keeps_process_then_exit_returns_shell_and_changes_identity() {
        let mut t=Tracker::default(); let running=ps(vec![p(1,0,None),p(2,1,Some("claude"))]);
        let first=t.observe(Some(1),false,Some("claude"),&running);
        assert_eq!(first.state,"agent"); assert!(t.history_valid());
        assert_eq!(t.observe(Some(1),false,Some("claude"),&running).process_id,first.process_id);
        assert_eq!(t.observe(Some(1),false,Some("claude"),&ps(vec![p(1,0,None)])).state,"shell");
        assert!(!t.history_valid());
        assert_eq!(t.last.as_ref().unwrap().process_id.as_deref(),Some("1:101"));
        let next=t.observe(Some(1),false,Some("claude"),&ps(vec![p(1,0,None),p(3,1,Some("codex"))]));
        assert_eq!(next.cli_id.as_deref(),Some("codex")); assert_ne!(next.process_id,first.process_id);
    }
    #[test] fn completed_cli_keeps_saved_conversation_until_a_replacement_is_observed() {
        let mut t=Tracker::default();
        let running=ps(vec![p(1,0,None),p(2,1,Some("claude"))]);
        t.observe(Some(1),false,Some("claude"),&running);
        let shell=ps(vec![p(1,0,None)]);
        assert_eq!(t.observe(Some(1),false,Some("claude"),&shell).state,"shell");
        assert!(!t.history_valid(),"the shell must not accept input as the old agent");
        assert!(t.saved_history_valid(),"a normal CLI exit must remain resumable");
        t.observe(Some(1),false,Some("claude"),&Processes::default());
        t.observe(Some(1),false,Some("claude"),&shell);
        assert!(t.saved_history_valid(),"later shell observations must not erase resume");
        let replacement=ps(vec![p(1,0,None),p(3,1,Some("claude"))]);
        t.observe(Some(1),false,Some("claude"),&replacement);
        assert!(!t.saved_history_valid(),"even the same provider's new run cannot inherit it");
    }
    #[test] fn conflicting_identity_disables_saved_resume_even_without_a_process_observation() {
        let mut t=Tracker::default();t.invalidate_history();
        assert!(!t.history_valid());assert!(!t.saved_history_valid());
        t.observe(Some(1),true,Some("claude"),&Processes::default());
        assert!(!t.saved_history_valid());
    }
    #[test] fn same_provider_new_generation_does_not_bind_old_conversation() {
        let mut t=Tracker::default();let mut process=p(2,1,Some("claude"));
        t.observe(Some(1),false,Some("claude"),&ps(vec![p(1,0,None),process.clone()]));
        process.generation=Some(999);
        t.observe(Some(1),false,Some("claude"),&ps(vec![p(1,0,None),process]));
        assert!(!t.history_valid());
    }
    #[test] fn outer_agent_wins_nested_tools_but_parallel_candidates_are_unknown() {
        let mut t=Tracker::default();
        let s=t.observe(Some(1),false,None,&ps(vec![p(1,0,None),p(2,1,Some("claude")),p(3,2,Some("codex"))]));
        assert_eq!(s.cli_id.as_deref(),Some("claude"));
        let mut other=Tracker::default();
        assert_eq!(other.observe(Some(1),false,None,&ps(vec![p(1,0,None),p(2,1,Some("claude")),p(3,1,Some("codex"))])).state,"unknown");
    }
    #[test] fn first_manual_cli_in_plain_shell_has_no_launch_conversation_binding() {
        let mut t=Tracker::default();
        let next=t.observe(Some(1),false,None,&ps(vec![p(1,0,None),p(2,1,Some("claude"))]));
        assert_eq!(next.cli_id.as_deref(),Some("claude"));assert!(!t.history_valid());
    }
    #[test] fn reused_parent_pid_never_adopts_an_older_unrelated_agent() {
        let mut t=Tracker::default();let mut root=p(10,0,None);root.generation=Some(500);
        let mut orphan=p(11,10,Some("claude"));orphan.generation=Some(100);
        assert_eq!(t.observe(Some(10),false,None,&ps(vec![root,orphan])).state,"shell");
    }
    #[test] fn uncertain_outer_wrapper_blocks_new_nested_candidate() {
        let mut t=Tracker::default();let mut node=p(2,1,None);node.shell=false;node.uncertain=true;
        assert_eq!(t.observe(Some(1),false,None,&ps(vec![p(1,0,None),node,p(3,2,Some("codex"))])).state,"unknown");
    }
    #[test] fn reused_pid_stale_branch_does_not_hide_live_opencode() {
        let mut root=p(10,0,None);root.generation=Some(500);
        let mut stale=p(11,10,None);stale.generation=Some(100);stale.shell=false;
        let mut live=p(12,10,Some("opencode"));live.generation=Some(600);
        let mut nested=p(13,11,Some("claude"));nested.generation=Some(700);
        let rows=ps(vec![root,stale,live,nested]);
        let state=Tracker::default().observe(Some(10),false,None,&rows);
        assert_eq!(state.cli_id.as_deref(),Some("opencode"));
        assert_eq!(state.process_id.as_deref(),Some("12:600"));
    }
    #[test] fn stale_branch_cannot_keep_previous_agent_or_hide_shell() {
        let root=p(10,0,None);
        let old=p(11,10,Some("claude"));
        let mut tracker=Tracker::default();
        assert_eq!(tracker.observe(Some(10),false,Some("claude"),&ps(vec![root.clone(),old.clone()])).state,"agent");
        let mut replacement=root;replacement.generation=Some(500);
        let mut nested=p(12,11,Some("opencode"));nested.generation=Some(600);
        let state=tracker.observe(Some(10),false,None,&ps(vec![replacement,old,nested]));
        assert_eq!(state.state,"shell");
        assert_eq!(tracker.current_cli(),None);
    }
    #[test] fn missing_generation_does_not_prove_a_stale_branch() {
        let mut root=p(10,0,None);root.generation=Some(500);
        let mut uncertain=p(11,10,None);uncertain.generation=None;uncertain.uncertain=true;
        let mut nested=p(12,11,Some("opencode"));nested.generation=Some(600);
        let state=Tracker::default().observe(Some(10),false,None,&ps(vec![root,uncertain,nested]));
        assert_eq!(state.state,"unknown");
    }
    #[test] fn wrappers_require_real_entrypoint_not_prompt_substrings() {
        assert_eq!(wrapper_cli("node.exe",r#"node "C:\Program Files\node_modules\@openai\codex\bin\codex.js" --prompt safe"#),Some("codex"));
        assert_eq!(wrapper_cli("node.exe",r#"node app.js --prompt "C:/node_modules/@openai/codex/bin/codex.js""#),None);
        assert_eq!(wrapper_cli("python.exe","python -m kimi_cli"),Some("kimi"));
        assert_eq!(binary("cursor.exe"),None);
        assert_eq!(binary("cursor-agent.exe"),Some("cursor"));
    }
    #[test] fn unknown_wrapper_prevents_false_shell() {
        let mut t=Tracker::default();let mut node=p(2,1,None);node.uncertain=true;
        assert_eq!(t.observe(Some(1),false,None,&ps(vec![p(1,0,None),node])).state,"unknown");
        assert_eq!(t.observe(Some(1),false,None,&ps(vec![p(1,0,None)])).state,"shell");
    }
}
