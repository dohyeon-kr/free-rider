cask "free-rider" do
  arch arm: "arm64", intel: "x64"

  version "0.46.0"
  sha256 arm:   "e7f1c3227883e5b5c277bbc9ae6f803c2b9a1d0a01e6ea3d8f5add005f40e548",
         intel: "29ee9c2c8313dce29f63f34f6c6727dac633b19219b3c2e244ff296e7954e3a2"

  url "https://github.com/dohyeon-kr/free-rider/releases/download/v#{version}/Free-Rider-#{version}-mac-#{arch}.dmg",
      verified: "github.com/dohyeon-kr/free-rider/"
  name "Free Rider"
  desc "All-free, open-source, local-first API client"
  homepage "https://dohyeon-kr.github.io/free-rider/"

  auto_updates true
  depends_on macos: ">= :ventura"

  app "Free Rider.app"
end
