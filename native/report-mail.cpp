#include <windows.h>
#include <mapi.h>
#include <cstdio>
#include <fcntl.h>
#include <io.h>
#include <string>

namespace {
bool readReport(FILE* input, std::string& bytes, std::wstring& body) {
    constexpr size_t limit = 32768;
    bytes.resize(limit + 1);
    const size_t length = std::fread(bytes.data(), 1, bytes.size(), input);
    if (!length || length > limit || std::ferror(input)) return false;
    bytes.resize(length);
    for (unsigned char c : bytes) {
        if (c < 32 && c != '\r' && c != '\n') return false;
    }
    body.resize(length);
    const int units = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, bytes.data(), static_cast<int>(length),
                                          body.data(), static_cast<int>(body.size()));
    if (!units) return false;
    body.resize(units);
    return body.starts_with(L"CCU-Planer · Bugreport\r\nProgrammversion: ");
}

// The parent supplies a newly created private working directory; no paths arrive over stdin.
bool workingDirectory(std::wstring& directory) {
    const DWORD capacity = GetCurrentDirectoryW(0,nullptr);
    if (!capacity) return false;
    directory.resize(capacity);
    const DWORD length = GetCurrentDirectoryW(capacity,directory.data());
    if (!length || length >= capacity) return false;
    directory.resize(length);
    const DWORD attrs = GetFileAttributesW(directory.c_str());
    return attrs != INVALID_FILE_ATTRIBUTES && (attrs & FILE_ATTRIBUTE_DIRECTORY) && !(attrs & FILE_ATTRIBUTE_REPARSE_POINT);
}

class Attachment {
public:
    Attachment(const std::wstring& directory, const wchar_t* name) : path(directory + L"\\" + name) {}
    Attachment(const Attachment&) = delete;
    Attachment& operator=(const Attachment&) = delete;
    ~Attachment() {
        if (created) DeleteFileW(path.c_str());
    }
    bool write(const std::string& bytes) {
        HANDLE file = CreateFileW(path.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_NEW, FILE_ATTRIBUTE_TEMPORARY, nullptr);
        if (file == INVALID_HANDLE_VALUE) return false;
        created = true;
        DWORD written = 0;
        const bool complete = WriteFile(file,bytes.data(),static_cast<DWORD>(bytes.size()),&written,nullptr) && written == bytes.size();
        const BOOL closed = CloseHandle(file);
        return complete && closed;
    }
    std::wstring path;
private:
    bool created = false;
};

int submit(LPMAPISENDMAILW sendMail, const std::string& bytes, std::wstring& body) {
    std::wstring directory;
    if (!workingDirectory(directory)) return 12;
    wchar_t fileName[] = L"Bugreport.txt";
    Attachment attachment(directory,fileName);
    if (!attachment.write(bytes)) return 12;
    MapiFileDescW file{};
    file.lpszPathName = attachment.path.data();
    file.lpszFileName = fileName;
    file.nPosition = static_cast<ULONG>(-1);

    wchar_t address[] = L"SMTP:ccubot@pm.me";
    wchar_t name[] = L"ccubot@pm.me";
    wchar_t subject[] = L"CCU-Planer - Bugreport";
    MapiRecipDescW recipient{};
    recipient.ulRecipClass = MAPI_TO;
    recipient.lpszAddress = address;
    recipient.lpszName = name;
    MapiMessageW message{};
    message.lpszSubject = subject;
    message.lpszNoteText = body.data();
    message.nRecipCount = 1;
    message.lpRecips = &recipient;
    message.nFileCount = 1;
    message.lpFiles = &file;
    switch (sendMail(0, 0, &message, 0, 0)) {
        case SUCCESS_SUCCESS: return 0;
        case MAPI_E_USER_ABORT: return 10;
        case MAPI_E_LOGON_FAILURE:
        case MAPI_E_NOT_SUPPORTED: return 11;
        default: return 12;
    }
}
} // namespace

int main(int argc, char**) {
    if (argc != 1 || _setmode(_fileno(stdin), _O_BINARY) == -1) return 12;
    std::string bytes;
    std::wstring body;
    if (!readReport(stdin,bytes,body)) return 12;
    const HMODULE mapi = LoadLibraryExW(L"mapi32.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
    if (!mapi) return 11;
    auto sendMail = reinterpret_cast<LPMAPISENDMAILW>(GetProcAddress(mapi, "MAPISendMailW"));
    const int result = sendMail ? submit(sendMail,bytes,body) : 11;
    FreeLibrary(mapi);
    return result;
}
