cask "free-rider" do
  arch arm: "arm64", intel: "x64"

  version "0.45.0"
  sha256 arm:   "881a4fc457155d09cd530528f0aa146ac4cba3e429ddff2fcce077392cbc9e57",
         intel: "043fe9c2a95034e57490cfd4cdcc357c2f7a1c1605dd7c4e1e1d53e72268bfc7"

  url "https://github.com/dohyeon-kr/free-rider/releases/download/v#{version}/Free-Rider-#{version}-mac-#{arch}.dmg",
      verified: "github.com/dohyeon-kr/free-rider/"
  name "Free Rider"
  desc "All-free, open-source, local-first API client"
  homepage "https://dohyeon-kr.github.io/free-rider/"

  auto_updates true
  depends_on macos: ">= :ventura"

  app "Free Rider.app"
end
