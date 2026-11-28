// Compile this executable independently. Its only mail provider is the in-memory fixture.
#include <windows.h>
#include <mapi.h>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <cwchar>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <fcntl.h>
#include <io.h>
#include <string>
#include <string_view>

namespace fixture {
constexpr char8_t inputText[] = u8"CCU-Planer · Bugreport\r\nProgrammversion: 0.3.137\r\nPrüfung: Grüße – 鳥 🚀";
std::string_view expectedReport;
std::filesystem::path area;
FILE* input = nullptr;
bool haveLibrary = true;
bool haveExport = true;
ULONG sendResult = SUCCESS_SUCCESS;
unsigned loads = 0, lookups = 0, sends = 0, unloads = 0;
int librarySentinel;

void require(bool ok, const char* reason) {
    if (!ok) { std::fprintf(stderr, "FAIL: %s\n", reason); std::exit(1); }
}

HMODULE WINAPI load(LPCWSTR file, HANDLE reserved, DWORD flags) {
    ++loads;
    require(file && !std::wcscmp(file,L"mapi32.dll") && !reserved && flags==LOAD_LIBRARY_SEARCH_SYSTEM32,
            "Only Windows System32 MAPI may be requested");
    return haveLibrary ? reinterpret_cast<HMODULE>(&librarySentinel) : nullptr;
}
ULONG WINAPI send(LHANDLE session, ULONG_PTR window, lpMapiMessageW message, FLAGS flags, ULONG reserved) {
    ++sends;
    require(!session && !window && !flags && !reserved,"No supplied session, logon or compose-dialog flag");
    require(message && message->nRecipCount==1 && message->lpRecips,"One fixed recipient");
    const auto& to=*message->lpRecips;
    require(to.ulRecipClass==MAPI_TO && to.lpszName && !std::wcscmp(to.lpszName,L"ccubot@pm.me")
            && to.lpszAddress && !std::wcscmp(to.lpszAddress,L"SMTP:ccubot@pm.me"),"Expected support mailbox");
    require(message->lpszSubject && !std::wcscmp(message->lpszSubject,L"CCU-Planer - Bugreport"),"Fixed subject");
    require(message->lpszNoteText,"Mail has a report body");
    std::string body(expectedReport.size(),'\0');
    const int length=WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,message->lpszNoteText,
        static_cast<int>(std::wcslen(message->lpszNoteText)),body.data(),static_cast<int>(body.size()),nullptr,nullptr);
    require(length==expectedReport.size() && body==expectedReport,"Complete Unicode mail body matches the reviewed report");
    require(message->nFileCount==1 && message->lpFiles && !message->lpOriginator,"One attachment, no sender override");
    const auto& file=*message->lpFiles;
    const auto* base=L"Bugreport.txt";
    require(file.nPosition==static_cast<ULONG>(-1) && !file.flFlags && file.lpszFileName && !std::wcscmp(file.lpszFileName,base)
         && file.lpszPathName && (area/base)==std::filesystem::path(file.lpszPathName),"Only designated absolute file and display name");
    std::ifstream attachment(area/base, std::ios::binary);
    require(attachment.is_open(),"Attachment exists while provider is called");
    const std::string bytes{std::istreambuf_iterator<char>(attachment),std::istreambuf_iterator<char>()};
    require(bytes==expectedReport,"Byte-identical UTF-8 attachment, including CRLF and Unicode, without BOM");
    return sendResult;
}
FARPROC WINAPI lookup(HMODULE module, LPCSTR name) {
    ++lookups;
    require(module==reinterpret_cast<HMODULE>(&librarySentinel) && name && !std::strcmp(name,"MAPISendMailW"),
            "Only the Unicode Simple MAPI function may be requested");
    return haveExport ? reinterpret_cast<FARPROC>(send) : nullptr;
}
BOOL WINAPI unload(HMODULE module) {
    ++unloads;
    require(module==reinterpret_cast<HMODULE>(&librarySentinel),"Release only the fixture provider");
    return TRUE;
}
} // namespace fixture

// All substitutions exist only in this test translation unit. No DLL is opened.
#undef stdin
#define stdin fixture::input
#define LoadLibraryExW fixture::load
#define GetProcAddress fixture::lookup
#define FreeLibrary fixture::unload
#define main reportMailMain
#include "../native/report-mail.cpp"
#undef main
#undef FreeLibrary
#undef GetProcAddress
#undef LoadLibraryExW
#undef stdin

namespace fixture {
void probe(const char* description, std::string_view body, int argc, int expectedCode,
           unsigned expectedLoads, unsigned expectedLookups, unsigned expectedSends, unsigned expectedUnloads) {
    int pipe[2]{};
    expectedReport=body;
    require(_pipe(pipe,65536,_O_BINARY)==0,"Create local test pipe");
    if (!body.empty()) require(_write(pipe[1],body.data(),static_cast<unsigned>(body.size()))==static_cast<int>(body.size()),"Write synthetic UTF-8 input");
    require(_close(pipe[1])==0,"Close the writer");
    input=_fdopen(pipe[0],"rb");
    require(input!=nullptr,"Open fixture stdin");
    loads=lookups=sends=unloads=0;
    const auto code=reportMailMain(argc,nullptr);
    std::fclose(input);
    input=nullptr;
    require(code==expectedCode,description);
    require(loads==expectedLoads && lookups==expectedLookups && sends==expectedSends && unloads==expectedUnloads,
            "Unexpected fixture call sequence");
    std::printf("PASS: %s\n",description);
}
} // namespace fixture

int main(int argc, char** argv) {
    using namespace fixture;
    require(argc==2,"Pass a new scratch directory for the native mail test");
    area=std::filesystem::absolute(argv[1]);
    require(area.wstring().find(L"\\work\\temp\\")!=std::wstring::npos && std::filesystem::create_directory(area),"Require new isolated temporary directory");
    std::filesystem::current_path(area);
    const std::string body(reinterpret_cast<const char*>(inputText),sizeof(inputText)-1);
    probe("Mail accepted with the same report in the body and its only UTF-8 attachment",body,1,0,1,1,1,1);
    const std::string maximum=body+std::string(32768-body.size(),'Z');
    probe("Exactly 32768 UTF-8 bytes delivered in both representations",maximum,1,0,1,1,1,1);
    require(std::filesystem::is_empty(area),"Attachments removed after successful submission");
    sendResult=MAPI_E_USER_ABORT;
    probe("User cancellation",body,1,10,1,1,1,1);
    require(std::filesystem::is_empty(area),"Attachments removed after provider cancellation");
    sendResult=MAPI_E_LOGON_FAILURE;
    probe("Unconfigured default account",body,1,11,1,1,1,1);
    sendResult=MAPI_E_NOT_SUPPORTED;
    probe("Unsupported provider",body,1,11,1,1,1,1);
    sendResult=MAPI_E_FAILURE;
    probe("Failed provider handoff",body,1,12,1,1,1,1);
    require(std::filesystem::is_empty(area),"Attachments removed after provider failure");
    {
        const auto foreign=area/L"Bugreport.txt";
        { std::ofstream sentinel(foreign, std::ios::binary); sentinel<<"Keep"; }
        probe("Foreign file collision rejected before sending",body,1,12,1,1,0,1);
        std::ifstream check(foreign, std::ios::binary);
        const std::string contents{std::istreambuf_iterator<char>(check),std::istreambuf_iterator<char>()};
        require(contents=="Keep","Foreign file survives intact");
        check.close();
        require(std::filesystem::remove(foreign) && std::filesystem::is_empty(area),"Only owned partial attachment cleaned up");
    }
    haveExport=false;
    probe("Unicode entry point absent",body,1,11,1,1,0,1);
    haveLibrary=false;
    probe("Mail provider unavailable",body,1,11,1,0,0,0);
    probe("Invalid UTF-8 rejected before provider lookup",body+"\xC3\x28",1,12,0,0,0,0);
    probe("Embedded NUL rejected before provider lookup",body+std::string("\0",1),1,12,0,0,0,0);
    probe("Unknown report format rejected","Not a support report",1,12,0,0,0,0);
    probe("Arbitrary file path rejected","C:\\Windows\\other.txt",1,12,0,0,0,0);
    probe("Unexpected prefixed header rejected",std::string(8,'\x01')+body,1,12,0,0,0,0);
    probe("UTF-8 BOM rejected","\xEF\xBB\xBF"+body,1,12,0,0,0,0);
    probe("Empty report rejected","",1,12,0,0,0,0);
    probe("32769-byte report rejected",maximum+"X",1,12,0,0,0,0);
    probe("No extra command-line inputs accepted",body,2,12,0,0,0,0);
    require(std::filesystem::is_empty(area),"No residual files on rejected inputs");
}
