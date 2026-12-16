use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::Path;
const MAX_BYTES:u64=16*1024*1024;
#[path="automation_restore_views.rs"]
pub mod views;
pub fn handles(name:&str)->bool{matches!(name,"space_restore_plan"|"space_restore"|"project_restore_plan"|"project_restore")||views::handles(name)}
fn restore_component(node:&Value,ids:&[Value])->Result<(),String>{
    match node{
        Value::Array(a)=>for x in a{restore_component(x,ids)?;},
        Value::Object(o)=>{
            if let Some(component)=o.get("component").and_then(Value::as_str){
                let config=&node["config"];
                match component{
                    "terminal"|"agent"=>{if !ids.iter().any(|id|id==&config["sessionId"]){return Err("Saved terminal panel has no matching terminal slot.".into());}},
                    "editor"=>{if config["filePath"].as_str().is_none(){return Err("Saved editor has no exact file path.".into());}},
                    "spale-browser"|"spale-swarm"=>(),
                    "explorer"|"problems"|"playlist"|"queue"|"source-control"|"git-panel"|"git-diff"|"git-history"|"git-branches"|"notes-browser"|"note-editor"|"journal"|"study-timer"|"android-preview"|"android-toolchain"|"extensions-manager"|"spale-assist"|"claude-sessions"|"agent-history"|"spale-chat"|"spale-board"|"spale-memory"|"spale-skills"|"spale-dashboard"|"spale-plugins"=>(),
                    _=>return Err(format!("Extension component '{component}' has no reviewed mount contract.")),
                }
            }
            for value in o.values(){restore_component(value,ids)?;}
        },_=>()
    }Ok(())
}
fn reviewed_panels(node:&mut Value,out:&mut Vec<Value>){
    match node{
        Value::Array(a)=>for x in a{reviewed_panels(x,out)},
        Value::Object(o)=>{
            if let Some(component)=o.get("component").and_then(Value::as_str).map(str::to_owned){
                let config=o.entry("config").or_insert_with(||json!({}));
                if matches!(component.as_str(),"spale-memory"|"spale-board"|"spale-browser"|"spale-swarm"){
                    if !config.is_object(){*config=json!({});}config["reviewedRestore"]=json!(true);
                }
                out.push(json!({"component":component,"id":o.get("id"),"noteId":o.get("config").and_then(|c|c.get("noteId")),"boardId":o.get("config").and_then(|c|c.pointer("/toolWindowState/boardId"))}));
            }
            for value in o.values_mut(){reviewed_panels(value,out);}
        },_=>()
    }
}
fn restore_paths(v:&Value,root:&str)->Result<(),String>{
    fn paths(v:&Value,key:&str,out:&mut std::collections::BTreeSet<String>){match v{
        Value::String(s)=>{let k=key.to_ascii_lowercase();if !s.is_empty()&&(k.ends_with("path")||k.ends_with("paths")||k.ends_with("cwd")||k.ends_with("folder")){out.insert(s.clone());}},
        Value::Array(a)=>for x in a{paths(x,key,out)},Value::Object(o)=>for(k,x)in o{paths(x,k,out)},_=>()
    }}
    let mut found=std::collections::BTreeSet::new();paths(v,"",&mut found);if found.len()>100{return Err("Saved composition exceeds 100 scoped paths.".into());}for path in found{crate::automation::check_path(&path,root)?;}Ok(())
}
pub fn restore_snapshot(data:&Value,root:&str,project:&str)->Result<Value,String>{
    if data["projectId"].as_str()!=Some(project){return Err("Saved Space belongs to another project.".into());}
    let source_revision=space_revision(data)?;restore_paths(data,root)?;
    let configs=data["terminalConfigs"].as_array().filter(|v|v.len()<=999).ok_or("Saved Space must name its terminal configs.")?;
    let ids=data["terminalSessionIds"].as_array().filter(|v|v.len()==configs.len()&&v.iter().all(Value::is_string)).ok_or("Saved terminal identities do not match its slots.")?;
    if ids.iter().filter_map(Value::as_str).collect::<std::collections::HashSet<_>>().len()!=ids.len(){return Err("Saved terminal identities are duplicated.".into());}
    restore_component(&data["dockLayout"],ids)?;restore_component(&data["floatingPanels"],ids)?;
    if !data["mediaState"].is_null(){
        let media=data["mediaState"].as_object().ok_or("Saved media state must be metadata.")?;
        if media.get("queue").is_some_and(|q|q.as_array().is_none_or(|q|q.len()>1000)){return Err("Saved media queue exceeds its controller limit.".into());}
    }
    let shells=if configs.iter().any(|t|t["type"]!="agent"){crate::shells::detect()}else{Vec::new()};
    let mut targets=Vec::new();
    for (index,t) in configs.iter().enumerate(){
        for key in ["command","env","launch","shellArgs","autoApprove","model","effort","serviceTier"]{if !t[key].is_null(){return Err(format!("Saved terminal slot {index} contains '{key}' without a reviewed restore contract."));}}
        let cwd=t["cwd"].as_str().filter(|v|!v.is_empty()).ok_or("Saved terminal needs an exact working folder.")?;crate::automation::check_path(cwd,root)?;
        let title=t["name"].as_str().unwrap_or("Terminal").chars().take(100).collect::<String>();
        if t["type"]=="agent"{
            let provider=t["cliId"].as_str().ok_or("Saved agent has no explicit provider.")?;
            let target=if t["historyKey"].as_str().is_some()||t["archiveId"].as_str().is_some(){
                let key=t["historyKey"].as_str();
                let archive=t["archiveId"].as_str().map(str::to_owned).or_else(||key.and_then(|k|crate::terminal_continuity::automation_target(k).ok()?.get("latestArchiveId")?.as_str().map(str::to_owned))).ok_or("Saved agent history has no exact archive.")?;
                let mut request=json!({"source":"studio","id":archive});if let Some(key)=key{request["historyKey"]=json!(key);}
                let target=crate::automation_history::resume_target(&request,root)?;
                if target["provider"]!=provider{return Err("Saved provider differs from its exact conversation.".into());}target
            }else if let Some(native)=t["conversationId"].as_str().filter(|s|!s.is_empty()){
                let mut target=crate::provider_history::automation::snapshot(provider,native)?;
                crate::automation::check_path(target["cwd"].as_str().ok_or("Saved conversation has no working folder")?,root)?;
                target["revision"]=json!(space_revision(&target)?);target
            }else{json!({"provider":provider,"cwd":cwd,"title":title,"revision":source_revision})};
            targets.push(json!({"kind":"agent","target":target,"title":title,"normalPermissionReset":t["autoAccept"]==true}));
        }else{
            let requested=t["shell"].as_str().unwrap_or("");
            let shell=shells.iter().find(|s|s.distro.is_none()&&(requested.is_empty()&&s.is_default||s.path.eq_ignore_ascii_case(requested))).ok_or("Saved shell is not an exact detected standard shell; select a supported shell in the app.")?;
            let mut target=json!({"kind":"shell","cwd":cwd,"shell":shell.path,"title":title});
            if t["historyKey"].as_str().is_some()||t["archiveId"].as_str().is_some(){
                let key=t["historyKey"].as_str();let archive=t["archiveId"].as_str().map(str::to_owned).or_else(||key.and_then(|k|crate::terminal_continuity::automation_target(k).ok()?.get("latestArchiveId")?.as_str().map(str::to_owned))).ok_or("Saved shell history has no exact archive.")?;
                let mut request=json!({"id":archive});if let Some(key)=key{request["historyKey"]=json!(key);}
                let history=crate::automation_history::shell_target(&request,root)?;for(key,value)in history.as_object().unwrap(){target[key]=value.clone();}
            }
            targets.push(target);
        }
    }
    let mut record=data.clone();let mut panels=Vec::new();reviewed_panels(&mut record["dockLayout"],&mut panels);reviewed_panels(&mut record["floatingPanels"],&mut panels);
    let manifest=json!({"id":data["id"],"name":data["name"],"source":"named saved record","sourceRevision":source_revision,"targets":targets,"paths":data["openFilePaths"],"panels":panels,"panelBehavior":"Bundled views read current account/project data. Media starts paused. Memory reads existing hubs without seeding or discovery. Board reads its saved selection without creating or relinking boards.","normalPermissions":true,"existingWork":"parked","persistentMcpRegistration":false});
    let revision=space_revision(&manifest)?;Ok(json!({"record":record,"manifest":manifest,"revision":revision}))
}
pub fn preflight(name:&str,input:&Value,root:&str)->Result<Value,String>{
    if views::handles(name){return views::review(name,input,root);}
    if !handles(name){return Err("Unknown saved Space restore operation.".into());}
    if name.starts_with("project_restore"){
        let snapshot=views::augment(project_snapshot(input,root)?,input,root,name.ends_with("_plan"))?;
        if name=="project_restore"&&input["expectedRevision"]!=snapshot["revision"]{return Err("Project, selected recovery source or conversation changed; review project_restore_plan again.".into());}
        return Ok(json!({"manifest":snapshot["manifest"],"revision":snapshot["revision"]}));
    }
    let data=crate::workspace::read_reviewed(input["id"].as_str().ok_or("Choose a saved Space.")?)?;
    let snapshot=views::augment(restore_snapshot(&data,root,&crate::project::current().ok_or("Open a project first")?)?,input,root,name.ends_with("_plan"))?;
    if name=="space_restore"&&input["expectedRevision"]!=snapshot["revision"]{return Err("Saved Space or one of its conversations changed; review space_restore_plan again.".into());}
    Ok(json!({"manifest":snapshot["manifest"],"revision":snapshot["revision"]}))
}
pub fn execute(name:&str,input:&Value,root:&str)->Result<Value,String>{
    if views::handles(name){return views::execute(name,input,root);}
    let review=preflight(name,input,root)?;
    if name.starts_with("project_restore"){
        let snapshot=views::augment(project_snapshot(input,root)?,input,root,name.ends_with("_plan"))?;if snapshot["revision"]!=review["revision"]{return Err("Project changed during acceptance.".into());}if name=="project_restore"{views::activate(&snapshot)?;}return Ok(snapshot);
    }
    let data=crate::workspace::read_reviewed(input["id"].as_str().unwrap())?;let snapshot=views::augment(restore_snapshot(&data,root,&crate::project::current().ok_or("Open a project first")?)?,input,root,name.ends_with("_plan"))?;
    if snapshot["revision"]!=review["revision"]{return Err("Saved Space changed during acceptance.".into());}
    if name=="space_restore"{views::activate(&snapshot)?;}
    Ok(snapshot)
}
fn digest(bytes:&[u8])->String{Sha256::digest(bytes).iter().map(|b|format!("{b:02x}")).collect()}
fn space_revision(v:&Value)->Result<String,String>{
    fn normalize(v:&Value,depth:usize,visited:&mut usize)->Result<Value,String>{
        *visited+=1;if *visited>100000||depth>32{return Err("Saved Space structure exceeds inspection limits.".into());}
        Ok(match v{
            Value::Number(n)=>json!(format!("n:{:016x}",n.as_f64().ok_or("Invalid saved number")?.to_bits())),
            Value::String(s)=>json!(format!("s:{s}")),
            Value::Array(a)=>json!(["a",a.iter().map(|v|normalize(v,depth+1,visited)).collect::<Result<Vec<_>,_>>()?]),
            Value::Object(o)=>{let mut keys:Vec<_>=o.keys().collect();keys.sort();json!(["o",keys.into_iter().map(|k|Ok(json!([k,normalize(&o[k],depth+1,visited)?]))).collect::<Result<Vec<Value>,String>>()?])},
            _=>v.clone(),
        })
    }
    let bytes=serde_json::to_vec(&normalize(v,0,&mut 0)?).map_err(|_|"Saved Space cannot be inspected.")?;
    if bytes.len()>MAX_BYTES as usize{return Err("Saved Space is too large for bounded automation inspection.".into());}Ok(digest(&bytes))
}
fn space_review_from(v:&Value,expected:&str,project:&str)->Result<Value,String>{
    if v["projectId"].as_str()!=Some(project){return Err("Saved Space does not belong to the current project.".into());}
    let revision=space_revision(v)?;if revision!=expected{return Err("Saved Space changed; read space_read again.".into());}
    let terminals=v["terminalConfigs"].as_array().or_else(||v["terminals"].as_array()).cloned().unwrap_or_default();
    if terminals.len()>64{return Err("Saved Space has too many terminal slots for automation review.".into());}
    let short=|v:&Value,n:usize|v.as_str().map(|s|s.chars().take(n).collect::<String>());
    let rows:Vec<_>=terminals.iter().map(|t|json!({"name":short(&t["name"],120),"type":short(&t["type"],40),"cli":short(&t["cliId"],80),"cwd":t["cwd"].as_str(),"hasHistory":!t["historyKey"].is_null()||!t["archiveId"].is_null()||!t["conversationId"].is_null(),"autoAccept":t["autoAccept"]==true,"storedLaunchMetadata":!t["command"].is_null()||!t["env"].is_null()||!t["launch"].is_null()||t["autoApprove"]==true})).collect();
    Ok(json!({"id":short(&v["id"],128),"name":short(&v["name"],120),"revision":revision,"terminals":rows,"coldRestoreSupported":false,"action":"Focus only the already-current live Space. No provider launches, history restore, stored commands, environment or permission changes are allowed."}))
}
pub fn space_review(input:&Value,root:&str,project:&str)->Result<Value,String>{
    let id=input["id"].as_str().ok_or("Choose a saved Space.")?;
    let v=crate::workspace::read(id);let review=space_review_from(&v,input["expectedRevision"].as_str().unwrap_or(""),project)?;
    fn paths(v:&Value,key:&str,out:&mut std::collections::BTreeSet<String>){match v{
        Value::String(s)=>{let k=key.to_ascii_lowercase();if !s.is_empty()&&(k.ends_with("path")||k.ends_with("paths")||k.ends_with("cwd")||k.ends_with("folder")){out.insert(s.clone());}},
        Value::Array(a)=>for x in a{paths(x,key,out)},Value::Object(o)=>for(k,x)in o{paths(x,k,out)},_=>()
    }}
    let mut checked=std::collections::BTreeSet::new();paths(&v,"",&mut checked);if checked.len()>100{return Err("Saved Space has more than 100 paths; inspect it in the app.".into());}
    for path in checked{crate::automation::check_path(&path,root)?;}Ok(review)
}
fn no_links(path:&Path)->bool{path.ancestors().all(|p|std::fs::symlink_metadata(p).is_ok_and(|m|{
    #[cfg(windows)]{use std::os::windows::fs::MetadataExt;!m.file_type().is_symlink()&&m.file_attributes()&0x400==0}
    #[cfg(not(windows))]{!m.file_type().is_symlink()}
}))}
fn document(bytes:&[u8])->Result<Value,String>{
    let v:Value=serde_json::from_slice(bytes).map_err(|_|"Project file is not valid JSON.")?;
    if v["magic"]!="SPALESTUDIO_SPV"||v["formatVersion"]!=1||!v["terminals"].is_array()||v["metadata"]["id"].as_str().is_none()||v["metadata"]["name"].as_str().is_none(){return Err("Choose a supported saved project file.".into());}Ok(v)
}
fn read_bounded(file:&mut std::fs::File)->Result<Vec<u8>,String>{let mut bytes=Vec::new();file.take(MAX_BYTES+1).read_to_end(&mut bytes).map_err(|_|"Project file cannot be read.")?;if bytes.len() as u64>MAX_BYTES{return Err("Project metadata operations support files up to 16 MiB.".into());}Ok(bytes)}
pub fn read_reviewed_document(path:&Path)->Result<Value,String>{
    if !no_links(path)||path.extension().and_then(|s|s.to_str()).is_none_or(|s|!s.eq_ignore_ascii_case("spv")){return Err("Choose an unlinked .spv snapshot.".into());}
    let _parents=lock_parents(path.parent().ok_or("Project folder unavailable")?)?;
    let mut options=std::fs::OpenOptions::new();options.read(true);
    #[cfg(windows)]{use std::os::windows::fs::OpenOptionsExt;options.share_mode(1).custom_flags(0x00200000);}
    let mut file=options.open(path).map_err(|_|"Project snapshot is busy or unavailable")?;
    let bytes=read_bounded(&mut file)?;document(&bytes)
}
fn project_snapshot(input:&Value,root:&str)->Result<Value,String>{
    let path=input["path"].as_str().ok_or("Choose an exact project file.")?;crate::automation::check_path(path,root)?;
    let saved=read_reviewed_document(Path::new(path))?;let id=saved["metadata"]["id"].as_str().ok_or("Project ID unavailable")?;
    if crate::project::current().as_deref()==Some(id){return Err("This project is already open; use its Space operations without replacing current work.".into());}
    let source=input["source"].as_str().unwrap_or("saved");
    let mut data=match source{"saved"=>saved.clone(),"recovery"=>crate::project::automation_recovery(id)?,_=>return Err("Choose saved or recovery explicitly.".into())};
    let source_revision=space_revision(&data)?;restore_paths(&data,root)?;
    let empty=data.pointer("/openRows/entries").and_then(Value::as_array).is_some_and(Vec::is_empty);
    let workspace_id=data["currentWorkspaceId"].as_str().filter(|s|!s.is_empty()).map(str::to_owned).unwrap_or_else(||format!("reviewed-{}",&source_revision[..24]));
    if let Some(rows)=data.pointer("/openRows/entries").and_then(Value::as_array){
        if rows.len()>100{return Err("Project contains too many open rows for reviewed restoration.".into());}
        if let Some(active)=data.pointer("/openRows/activeKey").and_then(Value::as_str){
            if rows.iter().find(|r|r["key"]==active).is_some_and(|r|!matches!(r["kind"].as_str(),Some("terminals"|"windows"|"board"|"memory"|"skills"|"dashboard"|"plugins"|"swarm"))){return Err("The saved active row restores a separate live runtime (Chat or emulator). Open that runtime through its own reviewed lifecycle before switching to the row.".into());}
        }
    }
    let mut workspace=data.clone();workspace["id"]=json!(workspace_id);workspace["projectId"]=json!(id);workspace["name"]=data["metadata"]["name"].clone();workspace["terminalConfigs"]=data["terminals"].clone();
    if empty{workspace["terminalConfigs"]=json!([]);workspace["terminalSessionIds"]=json!([]);workspace["dockLayout"]=Value::Null;workspace["floatingPanels"]=json!([]);}
    if workspace["terminalSessionIds"].is_null()&&workspace["terminalConfigs"].as_array().is_some_and(Vec::is_empty){workspace["terminalSessionIds"]=json!([]);}
    let mut snapshot=restore_snapshot(&workspace,root,id)?;
    snapshot["manifest"]["source"]=json!(source);snapshot["manifest"]["projectPath"]=json!(path);snapshot["manifest"]["projectId"]=json!(id);snapshot["manifest"]["sourceRevision"]=json!(source_revision);snapshot["manifest"]["savedFileRevision"]=json!(space_revision(&saved)?);
    snapshot["manifest"]["existingWork"]=json!("Must be idle: no terminals, queued runs, dirty editors or project processes. Current project recovery is saved before the switch.");
    snapshot["manifest"]["grantTransition"]=json!("Current automation connection closes. Approve a new grant in the destination project for further operations.");
    snapshot["manifest"]["inactiveRows"]=json!("Preserved as saved metadata; no inactive row is launched or hydrated.");
    snapshot["revision"]=json!(space_revision(&snapshot["manifest"])?);
    crate::core::drop_scrollback(&mut data);snapshot["project"]=data;snapshot["filePath"]=json!(path);Ok(snapshot)
}
fn name_ok(name:&str)->bool{
    let stem=name.split('.').next().unwrap_or("").to_ascii_uppercase();
    !name.is_empty()&&name.len()<=120&&name.trim()==name&&!name.ends_with('.')&&!name.contains("  ")&&!name.chars().any(|c|c.is_control()||"<>:\"/\\|?*".contains(c))
    &&!matches!(stem.as_str(),"CON"|"PRN"|"AUX"|"NUL")&&!((stem.starts_with("COM")||stem.starts_with("LPT"))&&stem.len()==4&&matches!(stem.as_bytes()[3],b'1'..=b'9'))
}
fn snapshot_at(path:&Path)->Result<Value,String>{
    if path.extension().and_then(|s|s.to_str()).is_none_or(|s|!s.eq_ignore_ascii_case("spv"))||!no_links(path){return Err("Choose an unlinked saved .spv project file.".into());}
    let bytes=read_bounded(&mut std::fs::File::open(path).map_err(|_|"Project is busy or unavailable.")?)?;let v=document(&bytes)?;
    Ok(json!({"path":path.to_string_lossy(),"projectId":v["metadata"]["id"],"name":v["metadata"]["name"],"sha256":digest(&bytes)}))
}
pub fn snapshot(path:&str)->Result<Value,String>{if !crate::core::folder_open_to_run(path){return Err(crate::core::DATA_FOLDER_REFUSAL.into());}snapshot_at(Path::new(path))}

fn lock_parents(path:&Path)->Result<Vec<std::fs::File>,String>{
    if !no_links(path){return Err("Linked or missing project folders are not supported.".into());}
    crate::automation_browser::lock_directory(path)
}
pub fn save_as(source:&str,target:&str,expected:&str)->Result<Value,String>{
    if !crate::core::folder_open_to_run(source)||!crate::core::folder_open_to_run(target){return Err("Neither project file may be in SpaleStudio's own data folder.".into());}
    let current=crate::project::current().ok_or("Open this project first.")?;
    let result=save_as_at(Path::new(source),Path::new(target),expected,&current)?;
    crate::project::add_recent(result["name"].as_str().unwrap_or(""),target,&current);Ok(result)
}
fn save_as_at(source:&Path,target:&Path,expected:&str,project_id:&str)->Result<Value,String>{
    if expected.len()!=64||!expected.bytes().all(|b|b.is_ascii_hexdigit())||!no_links(source)||source.extension().and_then(|s|s.to_str()).is_none_or(|s|!s.eq_ignore_ascii_case("spv"))||target.extension().and_then(|s|s.to_str()).is_none_or(|s|!s.eq_ignore_ascii_case("spv")){return Err("Choose a saved .spv source, new .spv target and current source SHA-256.".into());}
    let name=target.file_stem().and_then(|s|s.to_str()).filter(|s|name_ok(s)).ok_or("Choose an exact valid target filename.")?;
    let parent=target.parent().filter(|p|p.is_dir()).ok_or("The target parent directory must already exist.")?;
    let _source_parents=lock_parents(source.parent().ok_or("Source parent is unavailable.")?)?;
    let _target_parents=lock_parents(parent)?;
    #[cfg(not(windows))]{let _=(expected,project_id);return Err("Safe reviewed Save As requires the Windows build.".into());}
    #[cfg(windows)]{
        use std::os::windows::{fs::OpenOptionsExt,io::AsRawHandle};
        use windows::Win32::{Foundation::HANDLE,Storage::FileSystem::{GetFileInformationByHandle,BY_HANDLE_FILE_INFORMATION}};
        let mut file=std::fs::OpenOptions::new().read(true).share_mode(0).custom_flags(0x00200000).open(source).map_err(|_|"Source project is busy; retry after its current save completes.")?;
        let mut info=BY_HANDLE_FILE_INFORMATION::default();if unsafe{GetFileInformationByHandle(HANDLE(file.as_raw_handle()),&mut info)}.is_err()||info.nNumberOfLinks!=1||!no_links(source){return Err("Linked project files cannot be copied by automation.".into());}
        let bytes=read_bounded(&mut file)?;if digest(&bytes)!=expected{return Err("Source project changed after review; read project_details again.".into());}
        let mut data=document(&bytes)?;if data["metadata"]["id"].as_str()!=Some(project_id){return Err("This is not the current project.".into());}
        data["metadata"]["name"]=json!(name);data["metadata"]["updatedAt"]=json!(crate::core::now_iso());
        let content=serde_json::to_vec_pretty(&data).map_err(|_|"Project cannot be serialized.")?;
        let publish=(||->std::io::Result<()>{let mut new=crate::automation_browser::create_new_file(target)?;new.write_all(&content)?;new.sync_all()})();
        publish.map_err(|_|"Save As failed or the target already exists. Source and existing target were kept; inspect a newly created target for partial data before retrying.")?;
        Ok(json!({"path":target.to_string_lossy(),"name":name,"sha256":digest(&content),"data":data,"sourceKept":true}))
    }
}

pub fn rename(path:&str,name:&str,expected:&str)->Result<Value,String>{
    if !crate::core::folder_open_to_run(path){return Err(crate::core::DATA_FOLDER_REFUSAL.into());}
    let current=crate::project::current().ok_or("Open this project first.")?;
    let result=rename_at(Path::new(path),name,expected,&current)?;
    let next=result["path"].as_str().ok_or("Project rename returned no path.")?;
    if next!=path{crate::project::remove_recent(path);}
    crate::project::add_recent(name,next,&current);Ok(result)
}
fn rename_at(path:&Path,name:&str,expected:&str,project_id:&str)->Result<Value,String>{
    if !name_ok(name)||expected.len()!=64||!expected.bytes().all(|b|b.is_ascii_hexdigit()){return Err("Choose an exact valid name and the current project file SHA-256.".into());}
    if path.extension().and_then(|s|s.to_str()).is_none_or(|s|!s.eq_ignore_ascii_case("spv"))||!no_links(path){return Err("Linked or missing project files cannot be renamed.".into());}
    #[cfg(not(windows))]{let _=project_id;return Err("Safe reviewed project renaming requires the Windows build.".into());}
    #[cfg(windows)]{
        use std::os::windows::{fs::OpenOptionsExt,io::AsRawHandle,ffi::OsStrExt};
        use windows::Win32::{Foundation::HANDLE,Storage::FileSystem::{GetFileInformationByHandle,BY_HANDLE_FILE_INFORMATION,FILE_RENAME_INFO}};
        #[repr(C)] struct IoStatusBlock {status:usize,information:usize}
        #[link(name="ntdll")]
        unsafe extern "system" {fn NtSetInformationFile(file:*mut std::ffi::c_void,status:*mut IoStatusBlock,information:*const std::ffi::c_void,length:u32,class:u32)->i32;}
        let parent=path.parent().ok_or("Project parent is unavailable.")?;
        let _parents=lock_parents(parent)?;
        let mut file=std::fs::OpenOptions::new().access_mode(0x80000000|0x40000000|0x00010000).share_mode(0).custom_flags(0x00200000).open(path).map_err(|_|"Project is busy; retry after its current save completes.")?;
        let handle=HANDLE(file.as_raw_handle());let mut info=BY_HANDLE_FILE_INFORMATION::default();
        if unsafe{GetFileInformationByHandle(handle,&mut info)}.is_err()||info.nNumberOfLinks!=1||!no_links(path){return Err("Linked project files cannot be renamed.".into());}
        let bytes=read_bounded(&mut file)?;if digest(&bytes)!=expected{return Err("Project file changed after review; read project_details again.".into());}
        let mut data=document(&bytes)?;if data["metadata"]["id"].as_str()!=Some(project_id){return Err("This is not the current project.".into());}
        let target=parent.join(format!("{name}.spv"));
        let backup=parent.join(format!(".spale-project-before-{}.spv-backup",crate::core::new_uuid()));
        let mut recovery=std::fs::OpenOptions::new().write(true).create_new(true).open(&backup).map_err(|_|"Project recovery copy cannot be created; nothing changed.")?;
        recovery.write_all(&bytes).and_then(|_|recovery.sync_all()).map_err(|_|"Project recovery copy cannot be saved; nothing changed.")?;drop(recovery);
        let same=path.to_string_lossy().eq_ignore_ascii_case(&target.to_string_lossy());let mut renamed=false;
        if !same{
            let filename:Vec<u16>=target.file_name().ok_or("Project target has no filename")?.encode_wide().collect();
            let size=std::mem::size_of::<FILE_RENAME_INFO>()+filename.len()*2;
            let mut buffer=vec![0usize;size.div_ceil(std::mem::size_of::<usize>())];
            unsafe{
                let p=buffer.as_mut_ptr().cast::<FILE_RENAME_INFO>();std::ptr::write(p,FILE_RENAME_INFO::default());
                (*p).Anonymous.ReplaceIfExists=false;(*p).FileNameLength=(filename.len()*2) as u32;
                std::ptr::copy_nonoverlapping(filename.as_ptr(),(*p).FileName.as_mut_ptr(),filename.len());
                let mut status=IoStatusBlock{status:0,information:0};
                renamed=NtSetInformationFile(handle.0,&mut status,p.cast(),size as u32,10)>=0;
            }
        }
        let actual:&Path=if renamed{&target}else{path};
        data["metadata"]["name"]=json!(name);data["metadata"]["updatedAt"]=json!(crate::core::now_iso());
        let next=serde_json::to_vec_pretty(&data).map_err(|_|"Project metadata cannot be serialized.")?;
        if file.seek(SeekFrom::Start(0)).and_then(|_|file.write_all(&next)).and_then(|_|file.set_len(next.len() as u64)).and_then(|_|file.sync_all()).is_err(){
            return Err(format!("Project metadata update could not finish. Actual file: {}. Exact recovery copy: {}. Inspect before retrying.",actual.display(),backup.display()));
        }
        Ok(json!({"path":actual.to_string_lossy(),"fileRenamed":renamed,"name":name,"backupPath":backup.to_string_lossy(),"sha256":digest(&next),"data":data}))
    }
}

#[cfg(test)]mod tests{
    use super::*;
    #[test]fn automation_project_restore_snapshot_is_immutable_and_marks_read_existing_panels(){
        let data=json!({"id":"space","projectId":"project","name":"Fixture","terminalConfigs":[],"terminalSessionIds":[],"mediaState":{"queue":[],"currentItem":null},"dockLayout":{"children":[{"component":"spale-memory","id":"memory","config":{}},{"component":"spale-board","id":"board","config":{"toolWindowState":{"version":1,"kind":"board","boardId":"exact"}}},{"component":"notes-browser"},{"component":"source-control"}]}});
        let snap=restore_snapshot(&data,"D:/fixture","project").unwrap();assert_eq!(snap["record"]["dockLayout"]["children"][0]["config"]["reviewedRestore"],true);assert!(data["dockLayout"]["children"][0]["config"]["reviewedRestore"].is_null());assert_eq!(snap["manifest"]["panels"][1]["boardId"],"exact");
        let mut changed=data.clone();changed["name"]=json!("changed");assert_ne!(snap["revision"],restore_snapshot(&changed,"D:/fixture","project").unwrap()["revision"]);assert!(restore_snapshot(&data,"D:/fixture","another").is_err());
    }
    #[test]fn automation_project_restore_refuses_unbound_runtime_and_stored_commands(){
        let ids=vec![json!("t")];assert!(restore_component(&json!({"component":"third-party-extension","config":{}}),&ids).is_err());
        for component in ["spale-browser","spale-swarm"]{let mut v=json!({"component":component,"config":{}});assert!(restore_component(&v,&ids).is_ok());reviewed_panels(&mut v,&mut Vec::new());assert_eq!(v["config"]["reviewedRestore"],true);}
        assert!(restore_component(&json!({"component":"terminal","config":{"sessionId":"another"}}),&ids).is_err());
        let data=json!({"id":"space","projectId":"project","terminalConfigs":[{"cwd":"","command":"never run"}],"terminalSessionIds":["t"]});assert!(restore_snapshot(&data,"D:/fixture","project").unwrap_err().contains("command"));
    }
    #[test]fn automation_project_saved_space_review_matches_renderer_and_hides_authority_fields(){
        let v=json!({"id":"s","projectId":"p","terminalConfigs":[{"name":"A","type":"agent","cliId":"codex","cwd":"D:/fixture","historyKey":"private-history","env":{"SECRET":"must-not-appear"}}],"dockLayout":{"weight":100.0,"ratio":1e-7},"2":0,"10":-0.0,"😀":"wide","\u{e000}":"bmp"});
        let revision=space_revision(&v).unwrap();assert_eq!(revision,"e53fa7a0348c371349ef78e0d610d32b1a8e373846a44f1658201f220423009e");
        let review=space_review_from(&v,&revision,"p").unwrap();assert!(!review.to_string().contains("must-not-appear"));assert!(!review.to_string().contains("private-history"));assert_eq!(review["terminals"][0]["hasHistory"],true);assert_eq!(review["coldRestoreSupported"],false);
        let mut changed=v.clone();changed["terminalConfigs"][0]["env"]["SECRET"]=json!("changed");assert!(space_review_from(&changed,&revision,"p").is_err());assert!(space_review_from(&v,&revision,"different-project").is_err());
    }
    #[cfg(windows)]#[test]fn automation_project_rename_preserves_collision_stale_and_other_fields(){
        let root=std::env::temp_dir().join(format!("spale-rename-{}",crate::core::new_uuid()));std::fs::create_dir(&root).unwrap();
        let path=root.join("Old.spv");let target=root.join("New.spv");let data=json!({"magic":"SPALESTUDIO_SPV","formatVersion":1,"terminals":[],"metadata":{"id":"fixture","name":"Old"},"concurrentField":{"preserved":true}});
        let bytes=serde_json::to_vec(&data).unwrap();std::fs::write(&path,&bytes).unwrap();std::fs::write(&target,b"keep existing").unwrap();
        assert!(rename_at(&path,"New",&"0".repeat(64),"fixture").is_err());assert_eq!(std::fs::read(&path).unwrap(),bytes);
        let first=rename_at(&path,"New",&digest(&bytes),"fixture").unwrap();assert_eq!(first["fileRenamed"],false);assert_eq!(std::fs::read(&target).unwrap(),b"keep existing");assert_eq!(first["data"]["concurrentField"]["preserved"],true);
        let second=rename_at(&path,"Renamed",first["sha256"].as_str().unwrap(),"fixture").unwrap();assert_eq!(second["fileRenamed"],true);assert!(!path.exists());assert!(root.join("Renamed.spv").exists());
        assert_eq!(std::fs::read(first["backupPath"].as_str().unwrap()).unwrap(),bytes);
        std::fs::remove_dir_all(root).unwrap();
    }
    #[test]fn automation_project_names_cannot_escape_or_alias_reserved_files(){for n in ["../outside","CON","nul.txt","LPT1","bad:","trailing.","two  spaces",""]{assert!(!name_ok(n));}assert!(name_ok("New Project"));}
    #[cfg(windows)]#[test]fn automation_project_save_as_preserves_source_and_existing_destination(){
        let root=std::env::temp_dir().join(format!("spale-saveas-{}",crate::core::new_uuid()));std::fs::create_dir(&root).unwrap();
        let source=root.join("Old.spv");let target=root.join("New.spv");let bytes=serde_json::to_vec(&json!({"magic":"SPALESTUDIO_SPV","formatVersion":1,"terminals":[],"metadata":{"id":"fixture","name":"Old"},"extra":"preserved"})).unwrap();std::fs::write(&source,&bytes).unwrap();
        assert!(save_as_at(&source,&target,&"0".repeat(64),"fixture").is_err());assert!(!target.exists());
        let saved=save_as_at(&source,&target,&digest(&bytes),"fixture").unwrap();assert_eq!(saved["data"]["extra"],"preserved");assert_eq!(saved["data"]["metadata"]["name"],"New");assert_eq!(std::fs::read(&source).unwrap(),bytes);
        let existing=std::fs::read(&target).unwrap();assert!(save_as_at(&source,&target,&digest(&bytes),"fixture").is_err());assert_eq!(std::fs::read(&target).unwrap(),existing);std::fs::remove_dir_all(root).unwrap();
    }
}
