cask "free-rider" do
  arch arm: "arm64", intel: "x64"

  version "0.38.0"
  sha256 arm:   "52bb8511a485ed9753a4c53f13413d94f1508ddccf3c258f8c3db4a32af6961c",
         intel: "deeddee7e432e5688bbfb1199b76b93e0a3c63fbb2b6266d26addc5db556f08e"

  url "https://github.com/dohyeon-kr/free-rider/releases/download/v#{version}/Free-Rider-#{version}-mac-#{arch}.dmg",
      verified: "github.com/dohyeon-kr/free-rider/"
  name "Free Rider"
  desc "All-free, open-source, local-first API client"
  homepage "https://dohyeon-kr.github.io/free-rider/"

  auto_updates true
  depends_on macos: ">= :ventura"

  app "Free Rider.app"
end
