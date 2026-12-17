// Local synthetic fixture. Opens an MSI session without running installation actions.
#include "../installer/msi/NativePreflight.cpp"
#include <fstream>
#include <iostream>
#include <functional>

struct PromptState { int answer=IDNO; int count=0; bool safeDefault=true; };
int __stdcall testPrompt(void* raw,UINT message,MSIHANDLE) {
    if((message&0xff000000)!=INSTALLMESSAGE_USER) return 0;
    auto state=static_cast<PromptState*>(raw);
    ++state->count;
    state->safeDefault=state->safeDefault && (message&MB_DEFBUTTON2)==MB_DEFBUTTON2;
    return state->answer;
}
void check(bool value,const char* label) {
    if(!value) throw std::runtime_error(label);
    std::cout<<"PASS: "<<label<<"\n";
}
void rejects(const std::function<void()>& operation,const char* label) {
    bool failed=false;
    try {operation();} catch(const wstring&){failed=true;} catch(const UnsafeFolderPermissions&){failed=true;}
    check(failed,label);
}
int actionSequence(MSIHANDLE session,const wchar_t* action,bool ui=false) {
    PMSIHANDLE db=MsiGetActiveDatabase(session);MSIHANDLE raw=0;
    require(MsiDatabaseOpenViewW(db,ui?L"SELECT `Sequence` FROM `InstallUISequence` WHERE `Action` = ?":L"SELECT `Sequence` FROM `InstallExecuteSequence` WHERE `Action` = ?",&raw)==ERROR_SUCCESS,L"Cannot inspect action sequence");
    PMSIHANDLE view=raw;PMSIHANDLE params=MsiCreateRecord(1);
    require(MsiRecordSetStringW(params,1,action)==ERROR_SUCCESS && MsiViewExecute(view,params)==ERROR_SUCCESS,L"Cannot query action sequence");
    raw=0;require(MsiViewFetch(view,&raw)==ERROR_SUCCESS,L"Missing MSI action");PMSIHANDLE row=raw;
    return MsiRecordGetInteger(row,1);
}
wstring authoredProperty(MSIHANDLE session,const wchar_t* name) {
    PMSIHANDLE db=MsiGetActiveDatabase(session);MSIHANDLE raw=0;
    require(MsiDatabaseOpenViewW(db,L"SELECT `Value` FROM `Property` WHERE `Property` = ?",&raw)==ERROR_SUCCESS,L"Cannot inspect property defaults");
    PMSIHANDLE view=raw,params=MsiCreateRecord(1);
    require(MsiRecordSetStringW(params,1,name)==ERROR_SUCCESS && MsiViewExecute(view,params)==ERROR_SUCCESS,L"Cannot read property default");
    raw=0;require(MsiViewFetch(view,&raw)==ERROR_SUCCESS,L"Missing property default");PMSIHANDLE row=raw;
    wchar_t value[128]{};DWORD size=128;
    require(MsiRecordGetStringW(row,1,value,&size)==ERROR_SUCCESS,L"Cannot read property value");return value;
}
void sharedDirectory(const fs::path& path) {
    fs::create_directories(path);
    PSECURITY_DESCRIPTOR raw=nullptr;
    require(ConvertStringSecurityDescriptorToSecurityDescriptorW(
        L"D:P(A;OICI;FA;;;WD)",SDDL_REVISION_1,&raw,nullptr)!=FALSE,L"Fixture security descriptor");
    Local descriptor(raw);
    BOOL present=FALSE,defaulted=FALSE;PACL acl=nullptr;
    require(GetSecurityDescriptorDacl(raw,&present,&acl,&defaulted)!=FALSE && present,L"Fixture ACL");
    require(SetNamedSecurityInfoW(const_cast<wchar_t*>(path.c_str()),SE_FILE_OBJECT,
        DACL_SECURITY_INFORMATION|PROTECTED_DACL_SECURITY_INFORMATION,nullptr,nullptr,acl,nullptr)==ERROR_SUCCESS,L"Fixture ACL write");
}
int wmain(int argc,wchar_t** argv) {
    try {
        if(argc!=3) throw std::runtime_error("Expected fixture directory and read-only MSI input");
        const fs::path area=fs::absolute(argv[1]);
        require(area.wstring().find(L"\\work\\temp\\")!=wstring::npos && !fs::exists(area),L"Fixture must be a new workspace temporary directory");
        fs::create_directories(area);
        auto token=effectiveToken();
        const wstring oldFolder=L"C:\\Previous Planner",chosenFolder=L"F:\\Chosen Planner",foreignFolder=L"D:\\Foreign";
        verifyMigrationDirectory(chosenFolder,oldFolder,false,false,chosenFolder+L"\\");
        check(true,"MSI folder change validates its new target, not CAB removal source");
        verifyMigrationDirectory(oldFolder,oldFolder,false,false,oldFolder);
        verifyMigrationDirectory(chosenFolder,oldFolder,true,false,oldFolder);
        check(true,"same-folder MSI and CAB migration keep their separate ownership rules");
        verifyMigrationDirectory(chosenFolder,oldFolder,true,true,chosenFolder);
        check(true,"retained legacy CAB files do not become a removal target");
        rejects([&]{verifyMigrationDirectory(chosenFolder,oldFolder,false,false,oldFolder);},"MSI cannot redirect legacy removal to its old program folder");
        rejects([&]{verifyMigrationDirectory(chosenFolder,oldFolder,true,false,chosenFolder);},"CAB cleanup cannot substitute the new folder for the old folder");
        rejects([&]{verifyMigrationDirectory(chosenFolder,oldFolder,false,false,foreignFolder);},"foreign migration directory remains rejected");
        const auto first=area/L"SharedOne",second=area/L"SharedTwo";
        sharedDirectory(first);sharedDirectory(second);
        rejects([&]{verifyTree(first,token.get());},"shared write permissions detected");
        verifyTree(first,token.get(),true);
        check(true,"explicit shared-folder mode still completes structural validation");
        const auto missing=first/L"NotCreated"/L"Planner";
        check(callerCanInstallTree(missing) && !fs::exists(missing),"writable target is detected without creating a test directory");
        const auto denied=area/L"DeniedCreation";
        fs::create_directory(denied);
        PSECURITY_DESCRIPTOR deniedRaw=nullptr;
        require(ConvertStringSecurityDescriptorToSecurityDescriptorW(L"D:P(D;;0x2;;;WD)(A;OICI;FA;;;WD)",SDDL_REVISION_1,&deniedRaw,nullptr)!=FALSE,L"Denied fixture descriptor");
        Local deniedDescriptor(deniedRaw);BOOL deniedPresent=FALSE,deniedDefault=FALSE;PACL deniedAcl=nullptr;
        require(GetSecurityDescriptorDacl(deniedRaw,&deniedPresent,&deniedAcl,&deniedDefault)!=FALSE && deniedPresent,L"Denied fixture ACL");
        require(SetNamedSecurityInfoW(const_cast<wchar_t*>(denied.c_str()),SE_FILE_OBJECT,DACL_SECURITY_INFORMATION|PROTECTED_DACL_SECURITY_INFORMATION,nullptr,nullptr,deniedAcl,nullptr)==ERROR_SUCCESS,L"Denied fixture ACL write");
        check(!callerCanInstallTree(denied),"actual denied file creation requests elevation even when a folder exists");
        const auto probeFile=first/L"access-only.txt";
        {std::ofstream output(probeFile);output<<"unchanged";}
        check(callerCanReplace(probeFile) && fs::file_size(probeFile)==9,"replacement-rights probe does not change file contents");
        HANDLE busy=CreateFileW(probeFile.c_str(),GENERIC_READ,0,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
        require(busy!=INVALID_HANDLE_VALUE,L"Exclusive fixture handle");
        {Handle busyGuard(busy);rejects([&]{callerCanReplace(probeFile);},"a sharing violation is an error, not an administrator request");}
        fs::remove(probeFile);

        MsiSetInternalUI(INSTALLUILEVEL_NONE,nullptr);
        MSIHANDLE raw=0;
        const wstring msiPath=fs::path(argv[2]).make_preferred().wstring();
        const auto opened=MsiOpenPackageExW(msiPath.c_str(),MSIOPENPACKAGEFLAGS_IGNOREMACHINESTATE,&raw);
        require(opened==ERROR_SUCCESS,L"Cannot open read-only MSI fixture: "+std::to_wstring(opened));
        PMSIHANDLE session=raw;
        check(property(session,L"ProductVersion")==currentMsiVersion,"MSI version matches the compiled ownership manifest");
        MSIHANDLE rawSummary=0;
        require(MsiGetSummaryInformationW(0,msiPath.c_str(),0,&rawSummary)==ERROR_SUCCESS,L"Cannot read MSI privilege metadata");
        PMSIHANDLE summary=rawSummary;
        UINT summaryType=0;INT wordCount=0;FILETIME summaryTime{};wchar_t unused=0;DWORD unusedSize=0;
        require(MsiSummaryInfoGetPropertyW(summary,15,&summaryType,&wordCount,&summaryTime,&unused,&unusedSize)==ERROR_SUCCESS && summaryType==VT_I4,L"Invalid MSI privilege metadata");
        check((wordCount&8)==0,"MSI no longer suppresses the native Windows elevation request");
        check(authoredProperty(session,L"ALLUSERS")==L"2" && authoredProperty(session,L"MSIINSTALLPERUSER")==L"1","package authors explicit per-user mode without elevation");
        check(property(session,L"ALLUSERS").empty() && property(session,L"MSIINSTALLPERUSER")==L"1","Windows normalizes dual-purpose defaults to the per-user context");
        check(actionSequence(session,L"CostFinalize",true)<actionSequence(session,L"CcuSetupDlg",true) &&
              actionSequence(session,L"CcuSetupDlg",true)<actionSequence(session,L"CcuMaintenanceDlg",true) &&
              actionSequence(session,L"CcuMaintenanceDlg",true)<actionSequence(session,L"ConfigureCcuPrivileges",true) &&
              actionSequence(session,L"ConfigureCcuPrivileges",true)<actionSequence(session,L"ProgressDlg",true) &&
              actionSequence(session,L"ProgressDlg",true)<actionSequence(session,L"ExecuteAction",true),
              "privilege selection follows both folder and maintenance choices before executing the transaction");
        check(!same(property(session,L"ProductCode"),previousProducts[3]),"new release uses a different ProductCode from the minor-update family");
        check(actionSequence(session,L"InstallInitialize")<actionSequence(session,L"RemoveExistingProducts") &&
              actionSequence(session,L"RemoveExistingProducts")<actionSequence(session,L"ProcessComponents"),
              "previous-version removal is inside rollback and before new program writes");
        check(installedFiles({previousProducts[3],L"0.3.121",L""}).data()==std::span<const KnownFile>(msi121).data() &&
              installedFiles({previousProducts[3],L"0.3.129",L""}).data()==std::span<const KnownFile>(msi129).data(),
              "old minor-upgrade family selects exact 121 and 129 file manifests");
        check(installedFiles({previousProducts[6],L"0.3.132",L""}).data()==std::span<const KnownFile>(msi132).data(),
              "previous release selects its exact 132 ownership manifest");
        check(installedFiles({previousProducts[7],L"0.3.133",L""}).data()==std::span<const KnownFile>(msi133).data(),
              "previous release selects its exact 133 ownership manifest");
        check(installedFiles({previousProducts[8],L"0.3.134",L""}).data()==std::span<const KnownFile>(msi134).data(),
              "previous release selects its exact 134 ownership manifest");
        check(installedFiles({previousProducts[9],L"0.3.135",L""}).data()==std::span<const KnownFile>(msi135).data(),
              "previous release selects its exact 135 ownership manifest");
        check(installedFiles({previousProducts[19],L"0.3.145",L""}).data()==std::span<const KnownFile>(msi145).data(),"145 selects its exact ownership manifest");
        rejects([&]{installedFiles({previousProducts[19],L"0.3.144",L""});},"product 145 cannot borrow the 144 manifest");
        check(installedFiles({previousProducts[18],L"0.3.144",L""}).data()==std::span<const KnownFile>(msi144).data(),"144 selects its exact ownership manifest");
        rejects([&]{installedFiles({previousProducts[18],L"0.3.143",L""});},"product 144 cannot borrow the 143 manifest");
        check(installedFiles({previousProducts[17],L"0.3.143",L""}).data()==std::span<const KnownFile>(msi143).data(),"143 selects its exact ownership manifest");
        rejects([&]{installedFiles({previousProducts[17],L"0.3.142",L""});},"product 143 cannot borrow the 142 manifest");
        check(installedFiles({previousProducts[16],L"0.3.142",L""}).data()==std::span<const KnownFile>(msi142).data(),"142 selects its exact ownership manifest");
        rejects([&]{installedFiles({previousProducts[16],L"0.3.141",L""});},"product 142 cannot borrow the 141 manifest");
        check(installedFiles({previousProducts[15],L"0.3.141",L""}).data()==std::span<const KnownFile>(msi141).data(),"141 selects its exact ownership manifest");
        rejects([&]{installedFiles({previousProducts[15],L"0.3.140",L""});},"product 141 cannot borrow the 140 manifest");
        check(installedFiles({previousProducts[14],L"0.3.140",L""}).data()==std::span<const KnownFile>(msi140).data(),"140 selects its exact ownership manifest");
        rejects([&]{installedFiles({previousProducts[14],L"0.3.139",L""});},"product 140 cannot borrow the 139 manifest");
        check(installedFiles({previousProducts[13],L"0.3.139",L""}).data()==std::span<const KnownFile>(msi139).data(),
              "139 upgrade selects its exact ownership manifest");
        rejects([&]{installedFiles({previousProducts[13],L"0.3.138",L""});},"product 139 cannot borrow the 138 manifest");
        check(installedFiles({previousProducts[12],L"0.3.138",L""}).data()==std::span<const KnownFile>(msi138).data(),
              "138 upgrade selects its exact ownership manifest");
        rejects([&]{installedFiles({previousProducts[12],L"0.3.137",L""});},"product 138 cannot borrow the 137 manifest");
        check(installedFiles({previousProducts[11],L"0.3.137",L""}).data()==std::span<const KnownFile>(msi137).data(),
              "137 upgrade selects its exact ownership manifest");
        check(previousUsesCurrentMarker(previousProducts[10]) && !previousUsesCurrentMarker(previousProducts[2]),
              "session diagnostics upgrade distinguishes current and legacy markers");
        check(installedFiles({previousProducts[10],L"0.3.136",L""}).data()==std::span<const KnownFile>(msi136).data(),
              "previous release selects its exact 136 ownership manifest");
        rejects([&]{installedFiles({previousProducts[10],L"0.3.135",L""});},"product 136 cannot borrow the 135 manifest");
        rejects([&]{installedFiles({previousProducts[3],L"0.3.130",L""});},"an unrecognized legacy version cannot borrow an old ownership manifest");
        setProperty(session,L"REINSTALL",L"ALL");setProperty(session,L"REINSTALLMODE",L"vamus");
        check(wholeReinstall(session),"complete quiet reinstall is accepted");
        setProperty(session,L"REINSTALL",L"Planner");
        check(wholeReinstall(session),"full UI expansion of ALL to the sole Planner feature is accepted");
        setProperty(session,L"REINSTALL",L"Planner,Unknown");
        check(!wholeReinstall(session),"an unknown or partial feature list is rejected");
        setProperty(session,L"REINSTALL",L"");
        check(!wholeReinstall(session),"an unspecified reinstall cannot authorize an update");
        setProperty(session,L"REINSTALL",L"Planner");setProperty(session,L"REINSTALLMODE",L"amus");
        check(!wholeReinstall(session),"a missing package recache flag is still rejected");
        setProperty(session,L"REINSTALLMODE",L"vamus");setProperty(session,L"REMOVE",L"ALL");
        check(!wholeReinstall(session),"a removal cannot masquerade as a complete update");
        setProperty(session,L"REMOVE",L"");
        PromptState prompts;
        INSTALLUI_HANDLER_RECORD previous=nullptr;
        require(MsiSetExternalUIRecord(testPrompt,INSTALLLOGMODE_USER,&prompts,&previous)==ERROR_SUCCESS,L"Cannot attach synthetic MSI UI");
        setProperty(session,L"UILevel",L"2");
        rejects([&]{verifyChosenTree(session,first,token.get());},"quiet install requires explicit folder-specific permission");
        check(prompts.count==0,"quiet install cannot display or accept a hidden risk prompt");
        setProperty(session,L"CCUFOLDERRISKROOT",second.wstring());
        rejects([&]{verifyChosenTree(session,first,token.get());},"permission for another folder does not authorize this target");
        setProperty(session,L"CCUFOLDERRISKROOT",L"");
        setProperty(session,L"UILevel",L"5");
        bool cancelled=false;
        try {verifyChosenTree(session,first,token.get());} catch(const FolderChoiceCancelled&){cancelled=true;}
        check(cancelled && prompts.count==1,"declining the risk cancels before any installer action");
        check(property(session,L"CCUFOLDERRISKROOT").empty(),"declining does not retain permission");
        prompts.answer=IDYES;
        verifyChosenTree(session,first,token.get());
        check(prompts.count==2 && prompts.safeDefault,"affirmative risk approval uses a safe No default");
        check(same(property(session,L"CCUFOLDERRISKROOT"),first.wstring()),"approval is scoped to the selected physical folder");
        verifyChosenTree(session,first,token.get());
        check(prompts.count==2,"rechecking the approved folder does not prompt twice");
        prompts.answer=IDNO;cancelled=false;
        try {verifyChosenTree(session,second,token.get());} catch(const FolderChoiceCancelled&){cancelled=true;}
        check(cancelled && prompts.count==3,"changing folders requires a new decision");
        setProperty(session,L"UILevel",L"2");
        setProperty(session,L"CCUFOLDERRISKROOT",first.wstring());
        const auto file=first/L"payload.txt";
        {std::ofstream output(file);output<<"abc";}
        const KnownFile expected{L"payload.txt",3,"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"};
        verifyDigest(file,expected);
        {std::ofstream output(file);output<<"xyz";}
        rejects([&]{verifyDigest(file,expected);},"a folder opt-in cannot disable payload hash checks");
        const auto link=first/L"linked.txt";
        require(CreateHardLinkW(link.c_str(),file.c_str(),nullptr)!=FALSE,L"Fixture hard link");
        rejects([&]{verifyChosenTree(session,first,token.get());},"approved folders still reject multiply-linked program files");
        fs::remove(link);
        canonical((fs::path(folder(FOLDERID_ProgramFiles,token.get()))/L"CCU_InstallerPathTest").wstring(),token.get());
        check(true,"a Program Files subdirectory is permitted as a path choice");
        rejects([&]{canonical(folder(FOLDERID_ProgramFiles,token.get()),token.get());},"Program Files root cannot become the app directory");
        rejects([&]{canonical((fs::path(folder(FOLDERID_Windows,token.get()))/L"CCU_InstallerPathTest").wstring(),token.get());},"Windows system files remain outside the program target");
        MsiSetExternalUIRecord(previous,0,nullptr,nullptr);
        std::cout<<"PASS: offline installer folder-policy fixture complete\n";
        return 0;
    }catch(const wstring& error){std::wcerr<<error<<"\n";}
    catch(const std::exception& error){std::cerr<<error.what()<<"\n";}
    catch(...){std::cerr<<"Unexpected native fixture failure\n";}
    return 1;
}
